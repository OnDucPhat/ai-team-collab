"""Seed a local stack with a small Vietnamese team for a demo video.

Run it again before every take. It deletes every workspace the demo people own,
restores their names, photos and passwords, empties Mailpit and rebuilds the
demo workspace, so message times stay recent. It refuses any database that is
not local. Invitations need email, so memberships go straight into the database.
"""

import os
import uuid
from urllib.parse import urlsplit

import bcrypt
import httpx
import psycopg

BASE_URL = "http://127.0.0.1:8000"
MAILPIT_URL = "http://mailpit:8025"
LOCAL_DATABASE_HOSTS = {"db", "localhost", "127.0.0.1"}
WORKSPACE = "Nova Team"

# Local demo accounts only.
PASSWORD = "nova-demo-2026"
PEOPLE = {
    "anh": ("anh@nova.example.com", "Minh Anh", "owner"),
    "bao": ("bao@nova.example.com", "Quốc Bảo", "admin"),
    "ha": ("ha@nova.example.com", "Thu Hà", "member"),
    "long": ("long@nova.example.com", "Hoàng Long", "member"),
}
EVERYONE = tuple(PEOPLE)
# The video registers this account and invites it, so every run deletes it.
NEWCOMER = "linh@nova.example.com"

# name, category, sort, visibility, type, topic, members, creator
CHANNELS = (
    (
        "thông-báo",
        "Chung",
        0,
        "public",
        "announcement",
        "Thông báo chính thức của team",
        EVERYONE,
        "anh",
    ),
    ("trò-chuyện", "Chung", 1, "public", "text", "Chuyện ngoài lề", EVERYONE, "anh"),
    (
        "tuyển-dụng",
        "Chung",
        2,
        "public",
        "text",
        "Tìm thêm thành viên cho team",
        ("bao", "long"),
        "bao",
    ),
    (
        "ra-mắt-app",
        "Dự án Nova",
        0,
        "public",
        "text",
        "Chuẩn bị ra mắt Nova 1.0",
        EVERYONE,
        "anh",
    ),
    (
        "thiết-kế",
        "Dự án Nova",
        1,
        "public",
        "text",
        "Giao diện và hình ảnh",
        EVERYONE,
        "anh",
    ),
    (
        "ban-quản-lý",
        "Nội bộ",
        0,
        "private",
        "text",
        "Ngân sách và nhân sự",
        ("anh", "bao"),
        "anh",
    ),
)

# Whole days keep seeded times at the same time of day as the recording.
DAY = 24 * 60

# The AI sees message text without author names, so each message names its owner.
# minutes ago, author, text, {emoji: people}, replies (minutes ago, author, text)
MESSAGES = {
    "thông-báo": (
        (
            2 * DAY + 60,
            "anh",
            "📢 Nova 1.0 sẽ ra mắt vào thứ Sáu tuần này. Mọi trao đổi về ra mắt "
            "nằm trong kênh ra-mắt-app nhé!",
            {"🎉": EVERYONE[1:], "❤️": ("ha",)},
            (),
        ),
    ),
    "trò-chuyện": (
        (DAY + 30, "long", "Trưa nay ai đi ăn bún bò không?", {"🙋": ("ha",)}, ()),
        (DAY + 28, "ha", "Có mình! 12h xuống sảnh nha", {"👍": ("long",)}, ()),
    ),
    "thiết-kế": (
        (
            DAY + 90,
            "ha",
            "Mình vừa cập nhật bộ icon mới cho màn hình chính.",
            {"😍": ("anh", "long")},
            (),
        ),
    ),
    "tuyển-dụng": (
        (
            DAY + 120,
            "bao",
            "Team đang cần thêm một bạn frontend. Ai có người quen giới thiệu nhé!",
            {"🙌": ("long",)},
            (),
        ),
    ),
    "ban-quản-lý": (
        (DAY + 15, "anh", "Ngân sách quảng cáo tuần ra mắt là 5 triệu.", {}, ()),
        (DAY + 12, "bao", "Ok, mình giữ 1 triệu cho chi phí server.", {}, ()),
    ),
    "ra-mắt-app": (
        (
            2 * DAY + 50,
            "anh",
            "Chào cả nhà, mình mở kênh này để chuẩn bị ra mắt Nova 1.0 nhé.",
            {"🚀": ("bao", "ha", "long")},
            (),
        ),
        (
            2 * DAY + 47,
            "bao",
            "Nên ra mắt thứ Năm hay thứ Sáu? Thứ Năm thì hơi gấp cho phần test.",
            {},
            (
                (2 * DAY + 45, "long", "Mình cần thêm một ngày để test thanh toán."),
                (2 * DAY + 44, "ha", "Mình cũng nghiêng về thứ Sáu."),
            ),
        ),
        (
            2 * DAY + 40,
            "anh",
            "Chốt: Nova 1.0 ra mắt lúc 9h sáng thứ Sáu.",
            {"✅": ("bao", "ha", "long")},
            (),
        ),
        (
            2 * DAY + 35,
            "ha",
            "Banner trang chủ có 2 bản, xanh đậm và cam. Mọi người chọn giúp mình.",
            {},
            (
                (2 * DAY + 33, "bao", "Xanh đậm, hợp với logo hơn."),
                (2 * DAY + 32, "long", "+1 xanh đậm"),
            ),
        ),
        (
            2 * DAY + 28,
            "anh",
            "Thống nhất dùng banner xanh đậm cho trang chủ.",
            {"💙": ("ha", "bao")},
            (),
        ),
        (
            DAY + 55,
            "long",
            "Mình test thanh toán thấy lỗi: bấm nút Thanh toán hai lần thì bị trừ "
            "tiền hai lần.",
            {"😱": ("anh", "ha")},
            (
                (DAY + 52, "bao", "Để Bảo sửa, chiều nay xong."),
                (DAY + 5, "bao", "Bảo sửa xong lỗi trừ tiền hai lần rồi nhé."),
                (DAY + 2, "long", "Long test lại rồi, lỗi trừ tiền đã hết."),
            ),
        ),
        (
            DAY + 48,
            "ha",
            "Hà sẽ làm bộ ảnh chụp màn hình cho App Store, gửi trước tối thứ Tư.",
            {"👍": ("anh",)},
            (),
        ),
        (
            DAY + 40,
            "long",
            "App Store yêu cầu link chính sách bảo mật mà mình chưa có. Ai viết "
            "được phần này?",
            {"👀": ("bao",)},
            (),
        ),
        (
            DAY + 33,
            "bao",
            "Server hiện chịu được khoảng 150 người cùng lúc. Bảo sẽ nâng cấp "
            "server trước thứ Năm.",
            {"💪": ("anh", "long")},
            (),
        ),
        (
            75,
            "anh",
            "Quyết định: tuần đầu miễn phí cho 100 người đăng ký sớm nhất.",
            {"🔥": ("bao", "ha", "long")},
            (),
        ),
        (
            70,
            "ha",
            "Hay quá! Vậy mình có giới hạn mỗi người một mã mời không?",
            {},
            (),
        ),
        (
            62,
            "long",
            "Long sẽ test app trên máy Android cũ vào ngày mai.",
            {"👍": ("bao",)},
            (),
        ),
        (
            45,
            "bao",
            "Nếu hôm ra mắt server bị sập thì ai là người trực nhỉ?",
            {"🤔": ("ha",)},
            (),
        ),
    ),
}

TASKS = {
    "ra-mắt-app": (
        ("Chuẩn bị ảnh chụp màn hình App Store", "Thu Hà, trước tối thứ Tư", "todo"),
        ("Nâng cấp server", "Quốc Bảo, trước thứ Năm", "in_progress"),
        ("Sửa lỗi trừ tiền hai lần", None, "done"),
    )
}

# The seeded text is sent first, then edited to this, so it shows as edited.
EDITS = {
    "Server hiện chịu được khoảng 150 người cùng lúc. Bảo sẽ nâng cấp server "
    "trước thứ Năm.": "Server hiện chịu được khoảng 200 người cùng lúc. Bảo sẽ "
    "nâng cấp server trước thứ Năm."
}

GROUP = (
    (55, "long", "Tối thứ Sáu team mình đi ăn mừng ra mắt nhé?"),
    (53, "ha", "Ok luôn! Mình đặt bàn quán lẩu gần công ty nha"),
    (50, "anh", "Tuyệt, Minh Anh mời 🎉"),
)

DIRECT = (
    (35, "ha", "Minh Anh ơi, tối nay mình gửi bản nháp slide ra mắt nhé?"),
    (33, "anh", "Ok Hà, gửi trước 8h giúp mình nha."),
    (32, "ha", "Nhất trí 👌"),
)


def local_database_url() -> str:
    url = os.environ.get("DATABASE_URL", "")
    host = urlsplit(url).hostname
    if host not in LOCAL_DATABASE_HOSTS:
        raise SystemExit(f"Refusing to seed a database that is not local: {host}")
    return url


def restore_account(database_url: str, email: str, name: str) -> None:
    """Undo what earlier takes changed: password reset, new name or photo."""
    password_hash = bcrypt.hashpw(PASSWORD.encode(), bcrypt.gensalt()).decode()
    with psycopg.connect(database_url) as connection:
        connection.execute(
            "UPDATE users SET password_hash = %s, display_name = %s, "
            "avatar_url = NULL WHERE email = %s",
            (password_hash, name, email),
        )


def delete_newcomer(database_url: str) -> None:
    with psycopg.connect(database_url) as connection:
        user = connection.execute(
            "SELECT id FROM users WHERE email = %s", (NEWCOMER,)
        ).fetchone()
        if user is None:
            return
        connection.execute("DELETE FROM messages WHERE author_id = %s", user)
        connection.execute("DELETE FROM workspaces WHERE created_by = %s", user)
        connection.execute("DELETE FROM workspace_members WHERE user_id = %s", user)
        connection.execute("DELETE FROM users WHERE id = %s", user)


def empty_mailpit() -> None:
    try:
        httpx.delete(f"{MAILPIT_URL}/api/v1/messages", timeout=5)
    except httpx.HTTPError:
        print("Mailpit could not be emptied; old emails stay in the inbox.")


class Person:
    def __init__(self, key: str, database_url: str) -> None:
        email, name, self.role = PEOPLE[key]
        self.client = httpx.Client(
            base_url=BASE_URL, headers={"Origin": BASE_URL}, timeout=30
        )
        account = {"email": email, "password": PASSWORD}
        registered = self.client.post(
            "/auth/register", json={**account, "display_name": name}
        )
        # 409: the account is left from an earlier run.
        if registered.status_code != 409:
            registered.raise_for_status()
        restore_account(database_url, email, name)
        self.call("POST", "/auth/login", account)
        self.id = self.call("GET", "/users/me")["id"]

    def call(self, method: str, path: str, body: dict | None = None):
        response = self.client.request(method, path, json=body)
        if response.is_error:
            raise SystemExit(f"{method} {path}: {response.status_code} {response.text}")
        return response.json() if response.content else None

    def send(self, path: str, content: str) -> str:
        body = {"content": content, "client_request_id": str(uuid.uuid4())}
        return self.call("POST", path, body)["id"]


def main() -> None:
    database_url = local_database_url()
    empty_mailpit()
    people = {key: Person(key, database_url) for key in PEOPLE}
    owner = people["anh"]

    for person in people.values():
        for workspace in person.call("GET", "/workspaces"):
            if workspace["role"] == "owner":
                person.call("DELETE", f"/workspaces/{workspace['id']}")
    delete_newcomer(database_url)

    workspace_id = owner.call("POST", "/workspaces", {"name": WORKSPACE})["id"]
    root = f"/workspaces/{workspace_id}"
    members = list(people.values())
    with psycopg.connect(database_url) as connection:
        for person in members:
            connection.execute(
                "INSERT INTO workspace_members (workspace_id, user_id, role) "
                "VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
                (workspace_id, person.id, person.role),
            )
    for person in members:
        person.call("PUT", "/workspaces/default", {"workspace_id": workspace_id})

    channels = {}
    for name, category, sort, visibility, kind, topic, joined, creator in CHANNELS:
        body = {"name": name, "visibility": visibility, "type": kind}
        channel_id = people[creator].call("POST", f"{root}/channels", body)["id"]
        path = f"{root}/channels/{channel_id}"
        owner.call(
            "PATCH", f"{path}/organization", {"category": category, "sort": sort}
        )
        owner.call("PATCH", f"{path}/topic", {"topic": topic})
        with psycopg.connect(database_url) as connection:
            for key in joined:
                connection.execute(
                    "INSERT INTO channel_members (channel_id, workspace_id, user_id) "
                    "VALUES (%s, %s, %s) ON CONFLICT DO NOTHING",
                    (channel_id, workspace_id, people[key].id),
                )
        channels[name] = path

    ages: list[tuple[int, str]] = []
    for name, messages in MESSAGES.items():
        path = f"{channels[name]}/messages"
        for age, author, text, reactions, replies in messages:
            message_id = people[author].send(path, text)
            if text in EDITS:
                people[author].call(
                    "PATCH", f"{path}/{message_id}", {"content": EDITS[text]}
                )
            ages.append((age, message_id))
            for emoji, keys in reactions.items():
                for key in keys:
                    people[key].call(
                        "PUT",
                        f"{path}/{message_id}/reactions",
                        {"emoji": emoji, "active": True},
                    )
            for reply_age, reply_author, reply in replies:
                reply_id = people[reply_author].send(
                    f"{path}/{message_id}/replies", reply
                )
                ages.append((reply_age, reply_id))

    for name, tasks in TASKS.items():
        for title, description, status in tasks:
            body = {"title": title, "description": description, "status": status}
            owner.call("POST", f"{channels[name]}/tasks", body)

    group_id = owner.call(
        "POST",
        f"{root}/conversations",
        {"user_ids": [people["ha"].id, people["long"].id]},
    )["id"]
    for age, author, text in GROUP:
        message_id = people[author].send(f"{root}/channels/{group_id}/messages", text)
        ages.append((age, message_id))

    conversation_id = owner.call(
        "POST", f"{root}/conversations", {"user_ids": [people["ha"].id]}
    )["id"]
    for age, author, text in DIRECT:
        message_id = people[author].send(
            f"{root}/channels/{conversation_id}/messages", text
        )
        ages.append((age, message_id))

    with psycopg.connect(database_url) as connection:
        for age, message_id in ages:
            connection.execute(
                "UPDATE messages SET created_at = now() - make_interval(mins => %s) "
                "WHERE id = %s",
                (age, message_id),
            )

    print(
        f"Seeded {WORKSPACE}: {len(members)} members, {len(channels)} channels, "
        f"{len(ages)} messages. Sign in at http://localhost:5173/login; the "
        "accounts are at the top of backend/scripts/seed_demo.py."
    )


if __name__ == "__main__":
    main()
