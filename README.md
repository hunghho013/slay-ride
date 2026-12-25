# Slay Ride

A holiday trivia race for 2 to 7 people, each on their own phone.

**Play: https://hunghho013.github.io/slay-ride/**

## Play with a room code

1. One person opens the link and taps **Create a room**. They are the host.
2. Everyone else opens the same link and types the 4-letter code, or scans the QR code on the host's phone.
3. The host taps **Start the race**. Betting and answering are timed, but results wait until everyone taps ready.

Before starting, the host picks **Same room** or **Far apart**. In the same room, music plays from the host's phone. Far apart, it plays on everyone's. Anyone can tap **Sound on** or **Sound off** at the top of their own screen.

Want to try it alone? Create a room and tap **Add a robot**.

The host's browser runs the game, so the host should keep the page open with the screen on. If a page reloads, it picks up where it left off. For a big screen, add `&tv` to the end of the room's link.

## Play long distance

Friends can be anywhere, on any wifi or on mobile data. Send them the room's link, and start a call if you want to hear each other.

Phones first try to connect directly to the host, introduced by the free [PeerJS](https://peerjs.com) service. If that doesn't work within a few seconds, the game switches by itself to a backup route through a free public message service ([EMQX](https://www.emqx.com/en/mqtt/public-mqtt5-broker), or [HiveMQ](https://www.hivemq.com/mqtt/public-mqtt-broker/) if that is down). Anyone can listen in on those services, so names, answers and everything else are encrypted between the phones first. To test the backup route, add `&relay` to the end of a room's link.

These are free services with no guarantees. If one has a bad day, the server version below doesn't need them.

## Play from a computer instead

If room codes don't work for you and everyone is together, a Mac on the same wifi can run the game. You need [Node.js](https://nodejs.org) 20 or newer. Double-click **Start Slay Ride.command**, or run `npm start`, then scan the code it shows.

## Add your own category

Make a new file in `docs/questions`, such as `docs/questions/our-group.json`, then run `npm run questions` so the web version finds it. Anything you publish here is public, so leave out anything private.

```json
{
  "name": "About us",
  "type": "quiz",
  "questions": [
    {
      "level": "easy",
      "question": "Who once locked themselves out twice in one day?",
      "answer": "Mia",
      "wrong": ["Ben", "Theo", "Priya"],
      "fact": "The second time was in pajamas.",
      "source": ""
    }
  ]
}
```

- `level` is `easy`, `medium` or `hard`.
- `wrong` needs exactly 3 answers.
- `source` is an optional `https://` link, shown after the question.
- For closest guess questions, use `"type": "number"`, make `answer` a number, and leave out `level` and `wrong`. You can add a `unit`.
- For “most likely to” prompts, use `"type": "vote"`. Each one only needs a `question`.

If something is wrong with a question, the game skips it, and `npm start` says why.

Questions don't repeat between games until a category runs out. On the web, the host's browser remembers which were used. On a computer, delete `used-questions.json` to start fresh.

## Check it

`npm test` plays simulated games with 2 to 7 players and checks the rules and every question file.
