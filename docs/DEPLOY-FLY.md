# Private copy on Fly.io

Gives you a password-protected address that works on your phone. Expect about US$3 a month at list price (Singapore, 256 MB, 1 GB of storage), checked 26 December 2026. Fly's free plan includes US$5 of usage a month once a card is added; anything over is charged. See [current prices](https://fly.io/pricing.md).

**Keep it to yourself for now.** A password does not give you the right to share BOM's data with others. See [SOURCES.md](SOURCES.md).

Fly.io has retired its Sydney location and lists Singapore as the replacement.

Deployed this way on 26 December 2026: BOM and every other live source was reachable from Singapore. The container itself is tested on GitHub with every push.

## Once

1. Create an account at [fly.io](https://fly.io) and add a card.
2. Install Fly's command-line tool from [its instructions](https://fly.io/docs/flyctl/install/), then sign in:

   ```bash
   fly auth login
   ```

3. Pick a unique app name, such as `harbour-` plus something random. The name becomes your web address, `https://NAME.fly.dev`. To keep it out of a public repository, put it in a copy that git ignores:

   ```bash
   sed 's/CHANGE-ME/NAME/' fly.toml > fly.local.toml
   ```
4. In this project's folder, create the app and its storage, using your name:

   ```bash
   fly apps create NAME
   ```

   ```bash
   fly volumes create harbour_data --region sin --size 1 -a NAME
   ```

   Fly warns that one volume means one server with no spare. That is fine here.

5. Set the password. Use a long random one from your password manager: there is no limit on wrong guesses. Run this, type `HRW_PASSWORD=` followed by the password, press Return, then Control-D:

   ```bash
   fly secrets import --stage -a NAME
   ```

6. Start it. `--ha=false` prevents a second, paid server:

   ```bash
   fly deploy --ha=false -c fly.local.toml
   ```

## Check BOM is reachable

Do this first. BOM's feed uses FTP, which some hosts restrict.

```bash
fly ssh console -a NAME -C "python -m tools.verify_live"
```

`tide` fails until the next step; the other six should say PASS. If the BOM lines fail, this host will not work. Remove everything, which stops charges and deletes the stored history:

```bash
fly apps destroy NAME
```

## Add the tide table

Import the PDF on your Mac (see the [README](../README.md)), then copy the result up and restart:

```bash
fly ssh sftp put -a NAME data/tides/fort-denison-2026-2027.json /data/tides/fort-denison-2026-2027.json
```

```bash
fly apps restart NAME
```

## Use it

Open `https://NAME.fly.dev`. Any user name works with your password. On an iPhone, use Share, then Add to Home Screen.

| Task | Command |
|---|---|
| Update after a code change | `fly deploy --ha=false -c fly.local.toml` |
| See what it is doing | `fly logs -a NAME` |
| Change the password | `fly secrets import -a NAME` |
| See spending | `fly dashboard -a NAME` |

Fly takes daily storage snapshots and keeps them five days.
