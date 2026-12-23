---
title: Flux 4.1
description: The HTTP node becomes a full API client, the assistant can handle the whole app with the permissions you choose, and the editor stays fluid with everything open.
version: v4.1.0
date: "2026-12-23"
highlights:
  - title: A full API client in the HTTP node
    text: Tabs, GraphQL, OAuth 2.0, client certificates, and everything the server answered.
    to: the-http-node
  - title: An assistant that can do the work
    text: It runs, reads, saves and fixes workflows, and you decide what it has to ask first.
    to: the-assistant
  - title: Long results, whole
    text: See, search, copy and save the complete result of the last run.
    to: long-results
  - title: A fluid editor
    text: Dragging and typing no longer slow down with the panels and the chat open.
    to: speed
---

Trying an API used to mean opening another program, getting the request right there and copying it into Flux. This
version is about not needing that other program. The assistant and the editor's speed got the rest of the work.

## Before you update

- **Your workflows open as before.** Cookies written by hand in an HTTP node become a table. Nothing is written until
  you save.
- **A saved workflow with an HTTP node doesn't go back.** Once saved in 4.1, version 4.0.1 and earlier can't open it. If
  you share workflows, update Flux on every computer, or keep a copy.
- **The assistant starts in Manual mode**: it asks before it changes or runs anything. You can change it under the chat.

## The HTTP node

The method and the address share one bar, and the rest is in tabs that show what each one has set: **Parámetros**
(Parameters), **Autenticación** (Authentication), **Cabeceras** (Headers), **Cuerpo** (Body), **Cookies** and
**Ajustes** (Settings). **Ampliar** (Enlarge) opens it wide, with the request and the response side by side.

- **What came back**: status, time spent in each step, size, headers, cookies, redirects and what was really sent.
- **GraphQL**: the query, its variables and which operation to run. If the answer brings errors, the node fails even
  when the server says 200. You can turn that off.
- **OAuth 2.0**: create an access in **Ajustes → Conexiones** (Settings → Connections), with your account or from server
  to server, and use it in any HTTP node. Flux renews the permission when the service allows it.
- **Client certificates**, for servers that ask for one: PEM files, or a `.p12` or `.pfx`. Flux only shows it to the
  server in the address, never to another site it redirects to.
- **cURL both ways**: paste a command to fill in the node, or copy the node as a command.
- **Also new**: Digest authentication, any method, sending a file as the body, a proxy, choosing the HTTP version, and
  editing any table as text.

JSON and GraphQL are written in the same editor as scripts, with line numbers, folding and search.

Some sites that rejected Flux now answer: it speaks HTTP/2 and accepts compressed responses, as browsers do.

## The assistant

It could edit the canvas and test nodes. Now it can also run the whole workflow and wait for it, read past runs and the
console, save, activate or pause, work on your other workflows, and manage variables, connections and settings. All its
changes to a workflow in one reply are undone in one step.

You choose how much it asks, under the chat or with **Shift+Tab**:

- **Manual**: asks before changing or running anything.
- **Aceptar cambios** (Accept changes): changes the canvas without asking. It still asks to run, save or delete.
- **Autónomo** (Autonomous): asks for nothing. It can run code on your computer, send messages and delete workflows.

Before it runs code on your computer, the request shows you all of it.

In the chat, every message and block of code can be copied, long messages fold, and the box where you write grows and can
be enlarged. The list of models comes from each provider, so new ones appear without updating Flux.

## Long results

The history shows long results cut. Flux now keeps the whole result of the last run of each workflow while it is open:
you can see it, search it, copy it and save it as a file. Expressions always used the whole result, and still do.

## Speed

With a script and a long conversation open, dragging a node was slow and typing lagged. Both stay fluid now, and the
assistant opens at the end of the conversation without loading all of it.

## Fixed

- The next run of a schedule showed the one that had just started.
- An HTTP 419 is explained, instead of appearing as an unknown code.
- **Escape** closes the editor's search or suggestions first, not the window they are in.
- The backdrop behind windows is darker, so they stand out in the dark theme.

## Technical notes

- Redirects are followed by Flux, one at a time. That is what makes it possible to show each step, and to drop the
  credentials and the certificate when the site changes. **Ajustes** can keep the credentials, but never the
  certificate.
- With a client certificate, the connection always uses rustls. Without one, a server that rustls can't talk to gets a
  second try with the system's TLS.
- Private keys in the old encrypted PEM format (`Proc-Type: 4,ENCRYPTED`) aren't supported. The error gives the
  `openssl` command that converts them.
- Whole results are kept in memory, without secrets, and are gone when Flux closes.
- Each access of OAuth 2.0 keeps its secrets in the system keychain. The sign-in happens in your browser and comes back
  to an address on your own computer, with PKCE.
