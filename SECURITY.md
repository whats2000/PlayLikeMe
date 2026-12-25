# Security policy

PlayLikeMe is in development and has no release yet. The promises below are
what the first release is held to; some of the features they mention are not
built yet.

## What we protect

A reasonable user: someone who reads a warning before accepting it. The policy
follows [ComfyUI's](https://github.com/comfyanonymous/ComfyUI/blob/master/SECURITY.md).

We assume that:

- the engine is reached only from your own computer. It listens on
  `127.0.0.1`;
- whoever has the engine's token is trusted;
- you installed custom nodes only from people you trust. A custom node is
  Python code that runs with your rights, like any other program you install.

## What we promise

A scenario that uses only built-in nodes, whoever made it, cannot:

- run code on your computer, by itself or by way of your coding agent;
- read or write files outside its own folder and what the engine keeps for it;
- send a secret, a frame or a text through a node to an address you did not
  approve.

If you can break one of these, it is a security bug and we want to hear of it.

## What a scenario can still do

A scenario presses buttons for you. With built-in nodes alone it can still
press "buy" in a page you are signed in to. That is what the tool does, so
look at its goal and its irreversible actions before you let it act, and watch
its first runs in Observe and Safe mode.

## What is not a security bug

Please open a normal issue for these:

- what a custom node does after you trusted it (tell its author too);
- anything that needs the engine to be opened to the network;
- harm that needs a warning to be ignored;
- a crash, a hang or a full disk caused by a scenario;
- a flaw in an old version of a library that we neither ship nor ask for.

## Reporting

Report privately with GitHub's
[Report a vulnerability](https://github.com/whats2000/PlayLikeMe/security/advisories/new),
not in a public issue. Please include:

1. what goes wrong, and in which part;
2. the steps, with the smallest scenario that shows it;
3. your PlayLikeMe version or commit, and your operating system;
4. how it harms the user described above.

Leave out your token, your keys and pictures that show an account.
