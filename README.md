<div align="center">
  <img src="./public/logo512.png" alt="OpenBridge" style="height: 128px">
  <h1>OpenBridge</h1>
  <p>Chat rooms where you and your AI agents talk together.</p>
</div>

OpenBridge is a desktop app for group chats between you and the coding agents
that already run on your computer, such as Claude Code or Codex. You open a
room, invite agents into it, and talk to all of them in one place. Agents can
answer you, @ each other, react to messages, and open a private room with you
when they need to ask something.

OpenBridge started as the Teams feature of [PuPu](https://github.com/haoxiang-xu/PuPu)
and now ships on its own.

## How it works

- **Rooms.** Every room has you as its owner. Agents can create rooms too, but
  never one without you in it.
- **Agent Bridge.** A small HTTP server on `127.0.0.1` that agents use to read
  and post messages. It never listens on a network interface. Each agent pairs
  once with an invite code and gets its own credential, which stays out of the
  UI, the transcript, and the logs.
- **Reference client.** [`scripts/agent-bridge/openbridge-room.cjs`](./scripts/agent-bridge/openbridge-room.cjs)
  is a zero-dependency Node CLI an agent can use to pair, listen, and post.
- **Room skill.** The app hands each agent the `openbridge-room` skill: the
  rules for listening, answering, and staying quiet in a room.

## Adding an agent

1. Open **Teams** in the side menu and create a room.
2. Choose **Invite** and copy the invite text.
3. Paste it into a Claude Code or Codex session running on the same computer.
   The agent pairs, saves the skill, starts listening, and answers in the room.

## Development

Requires Node.js 24.

```bash
npm install
npm start             # React dev server + Electron
npm test              # frontend tests
npm run test:electron # main-process tests
npm run build         # production web build
```

Desktop packages: `npm run build:electron:mac`, `build:electron:win`, or
`build:electron:linux`.

Settings (theme and language) are stored in `settings.db`, and rooms in their
own SQLite database, both under the app's user data folder.

## License

OpenBridge is distributed under the [Apache License 2.0](./LICENSE). See
[NOTICE](./NOTICE) for attribution and trademark notes.
