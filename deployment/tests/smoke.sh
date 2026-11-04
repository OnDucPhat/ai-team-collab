#!/bin/bash
set -euo pipefail
image=$1
cleanup() {
  docker rm -f qldapm-ci-api qldapm-ci-db qldapm-ci-proxy >/dev/null 2>&1 || true
  docker network rm qldapm-ci >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker network create qldapm-ci
docker run -d --name qldapm-ci-db --network qldapm-ci \
  -e POSTGRES_PASSWORD=ci-only-password postgres:17
for attempt in $(seq 1 30); do
  if docker exec qldapm-ci-db pg_isready -U postgres; then break; fi
  sleep 2
done
database='postgresql://postgres:ci-only-password@qldapm-ci-db:5432/postgres'
docker run --rm --network qldapm-ci -e DATABASE_URL="$database" \
  "$image" python -m alembic upgrade head
docker run -d --name qldapm-ci-api --network qldapm-ci \
  -p 127.0.0.1:8111:8000 -e DATABASE_URL="$database" \
  -e SESSION_SECRET=ci-only-secret-with-at-least-32-bytes \
  -e SESSION_COOKIE_SECURE=false --read-only --tmpfs /tmp \
  --cap-drop ALL --security-opt no-new-privileges "$image"
for attempt in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8111/health; then break; fi
  sleep 2
done
docker exec qldapm-ci-api python -c \
  'from app.core.database import get_engine; from sqlalchemy import text; c=get_engine().connect(); assert c.execute(text("SELECT 1")).scalar()==1; c.close()'
python - <<'PY'
from pathlib import Path
from deployment.receive import caddy_config
config=caddy_config('ci.example.test',Path('/srv'),8111)
Path('Caddyfile.ci').write_text(
    config.replace('ci.example.test {', 'http://:8080 {')
    .replace('reverse_proxy 127.0.0.1:8111', 'reverse_proxy qldapm-ci-api:8000')
)
PY
docker run -d --name qldapm-ci-proxy --network qldapm-ci \
  -p 127.0.0.1:8080:8080 \
  -v "$PWD/Caddyfile.ci:/etc/caddy/Caddyfile:ro" \
  -v "$PWD/bundle/frontend:/srv/frontend:ro" caddy:2.11
for attempt in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8080/health.json; then break; fi
  sleep 2
done
python - <<'PY'
import http.cookiejar
import json
import urllib.error
import urllib.request

base='http://127.0.0.1:8080'
jar=http.cookiejar.CookieJar()
client=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
def request(path,body=None,origin=None,extra_headers=None,method=None):
    headers={'Content-Type':'application/json'}
    if origin: headers['Origin']=origin
    if extra_headers: headers.update(extra_headers)
    return client.open(urllib.request.Request(base+path,data=json.dumps(body).encode() if body is not None else None,headers=headers,method=method))
for path in ['/','/login','/register','/profile','/forgot-password','/reset-password']:
    assert b'<html' in request(path).read()
assert json.load(request('/health'))=={'service':'backend','status':'ok'}
assert json.load(request('/health.json'))['status']=='ok'
assert json.load(request('/openapi.json'))['info']['title']=='AI-Powered Team Collaboration API'
user={'display_name':'Deployment CI','email':'deployment-ci@example.com','password':'Valid-ci-password-2026!'}
assert request('/auth/register',user).status==201
assert request('/auth/login',{'email':user['email'],'password':user['password']}).status==200
assert json.load(request('/auth/session'))['email']==user['email']
# Exercise same-origin writes through the real proxy, including spoofed scheme.
workspace=json.load(request('/workspaces',{'name':'Deployment check'},base))
path='/workspaces/'+workspace['id']
assert request(path,{'name':'Forwarded headers check'},base,
               {'X-Forwarded-Proto':'https','X-Forwarded-Host':'attacker.example'},'PATCH').status==200
try:
    request(path,{'name':'Must fail'},'https://attacker.example',method='PATCH')
except urllib.error.HTTPError as error:
    assert error.code==403
else:
    raise AssertionError('Cross-origin write was accepted')
print('Production image/proxy smoke passed: SPA, API, database, cookie and CSRF.')
PY

# Use the production image's transport dependency against the actual Caddy upgrade.
docker run --rm -i --network container:qldapm-ci-proxy "$image" python - <<'PY'
import json
from uuid import uuid4

import httpx
from websockets.exceptions import ConnectionClosed, InvalidStatus
from websockets.sync.client import connect

base = 'http://127.0.0.1:8080'
with httpx.Client(base_url=base) as client:
    response = client.post('/auth/login', json={
        'email': 'deployment-ci@example.com', 'password': 'Valid-ci-password-2026!',
    })
    assert response.status_code == 200
    headers = {'Cookie': 'session=' + client.cookies['session']}
    origin_headers = {'Origin': base}
    workspace = client.get('/workspaces').json()[0]['id']
    channels = f'/workspaces/{workspace}/channels'
    response = client.post(channels, json={'name': 'Reaction smoke'}, headers=origin_headers)
    assert response.status_code == 201
    channel = response.json()['id']
    messages = f'{channels}/{channel}/messages'
    response = client.post(messages, json={
        'content': 'React through Caddy', 'client_request_id': str(uuid4()),
    }, headers=origin_headers)
    assert response.status_code == 201
    message = response.json()['id']
    for origin in [None, 'https://foreign.example']:
        try:
            with connect('ws://127.0.0.1:8080/ws', origin=origin,
                         additional_headers=headers, proxy=None):
                raise AssertionError('Untrusted WebSocket origin accepted')
        except InvalidStatus as error:
            assert error.response.status_code == 403
    for attempt in range(2):
        with connect('ws://127.0.0.1:8080/ws', origin=base,
                     additional_headers=headers, proxy=None) as socket:
            assert json.loads(socket.recv(timeout=5))['type'] == 'connection.ready'
            socket.send(json.dumps({'type': 'ping', 'payload': {}}))
            assert json.loads(socket.recv(timeout=5))['type'] == 'pong'
            socket.send(json.dumps({'type': 'channel.join', 'payload': {'channel_id': channel}}))
            assert json.loads(socket.recv(timeout=5))['type'] == 'channel.joined'
            response = client.put(f'{messages}/{message}/reactions', json={
                'emoji': '\U0001f44d', 'active': attempt == 0,
            }, headers=origin_headers)
            assert response.status_code == 200
            assert json.loads(socket.recv(timeout=5)) == {
                'type': 'message.reactions_updated',
                'payload': {'channel_id': channel, 'message_id': message},
            }
            snapshot = client.get(messages + '/reactions', params={'message_ids': message})
            assert snapshot.status_code == 200
            assert snapshot.json()['items'] == [response.json()]
            if attempt == 0:
                assert response.json()['reactions'] == [
                    {'emoji': '\U0001f44d', 'count': 1, 'reacted_by_me': True},
                ]
            else:
                assert response.json()['reactions'] == []
    with connect('ws://127.0.0.1:8080/ws', origin=base,
                 additional_headers=headers, proxy=None) as socket:
        socket.recv(timeout=5)
        assert client.post('/auth/logout').status_code == 204
        socket.send(json.dumps({'type': 'ping', 'payload': {}}))
        try:
            socket.recv(timeout=5)
            raise AssertionError('Revoked WebSocket session accepted')
        except ConnectionClosed as error:
            assert error.rcvd.code == 4401
print('WebSocket production proxy smoke passed: cookie, origin, reconnect, reactions, revocation.')
PY
