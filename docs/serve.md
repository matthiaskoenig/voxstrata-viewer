# Watching runs

The viewer shows a simulation while it runs. The simulator serves the stores of a directory (the
results and the `geometry/1` stores of vessel trees) over HTTP with `voxstrata serve`, and the
viewer lists them, opens one and draws each output time soon after the simulation has written it. Where the server allows it, the viewer also starts a run
of a study in that directory and stops it.

```bash
voxstrata serve results/ --cors https://matthiaskoenig.github.io
# listening on 127.0.0.1:8787
# viewer: https://matthiaskoenig.github.io/voxstrata-viewer/?store=http://127.0.0.1:8787/#token=3f9c...
```

The second line is the address that opens the server in the viewer, with the token the server
made at its start. The token is in the address's hash, which the browser sends to no server; the
viewer keeps it for the tab and takes it out of the address bar.

What the viewer shows of a server, its stores and its runs is in
[A server's stores and runs](index.md#a-servers-stores-and-runs). How to start the server, its
options, the token, CORS and the runs it starts are in the simulator's
[Serving results](https://matthiaskoenig.github.io/voxstrata/serve/).
