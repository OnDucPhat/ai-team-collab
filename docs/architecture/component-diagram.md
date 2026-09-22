# Component architecture

Component diagram for the AI-Powered Team Collaboration Platform. It records the shape agreed in [ADR-0001](../adr/0001-tech-stack.md) and [ADR-0002](../adr/0002-websocket.md).

Picture: [component-diagram.svg](component-diagram.svg). The boxes are placed on a grid so the connectors stay straight.

![Component diagram](component-diagram.svg)

## Boundaries

The browser holds one React application. It calls the API over HTTPS and keeps a WebSocket open for the channel the user is reading.

The API is one FastAPI process. Authentication, workspaces, channels, messages, tasks, and AI assist are modules inside that process, not separate services. Realtime is a room map in the same process: each channel id points at the sockets currently joined to it. There is no Socket.IO service and no SignalR service.

Supabase is the PostgreSQL database, reached only from the API. The browser never queries it. Supabase Auth, Realtime, and Storage are not part of this architecture.

## What is deliberately outside the API

| Box | Why it is outside |
|---|---|
| File storage | Provider is still [SCRUM-26](https://6agents.atlassian.net/browse/SCRUM-26). Messages will store a reference and upload through a signed URL. |
| LLM provider | M6 is a later sprint. The AI module will call it. The provider is not chosen here. |

Tasks (M5) and AI assist (M6) are drawn now so the module boundaries stay stable, and they are not Sprint 1 work.

## Sprint 1 slice

Sprint 1 runs the web application, the authentication module, and the database. The other modules exist in the diagram so later sprints extend this picture instead of replacing it.
