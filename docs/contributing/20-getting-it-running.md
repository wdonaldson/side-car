## Getting it running

You need Node 22 or later. From the repo root:

```bash
npm install
npm run dev     # builds the web shell, starts the service on 127.0.0.1:4317 and opens it
npm run ci      # lint, typecheck and tests; run before every commit
```

The service prints a link with a launch token; it refuses any request without that token. Set `PRDASH_NO_OPEN=1` to skip opening the browser and `PRDASH_PORT` to change the port.
