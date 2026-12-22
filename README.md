# repo-life

**Your repo's life story as one animated SVG, right in your README.**

![Twelve years of kubernetes/kubernetes in sixteen seconds](https://github.com/ahmad3a4/repo-life/raw/main/docs/kubernetes.svg)

Directories grow, files light up when they change and go dark when they're left alone, and releases tick past. It's a single image: no JavaScript, no server, nothing to host.

## See yours now

Run this inside any Git repo, then open `repo-life.svg` in a browser:

```sh
npx repo-life
```

You need Git and Node 22.18 or newer. Your code never leaves your machine.

## Add it to your README

1. Save this as `.github/workflows/repo-life.yml`:

   ```yaml
   name: repo-life
   on:
     schedule: [{ cron: '17 6 * * 1' }] # every Monday
     workflow_dispatch:
   permissions:
     contents: write
   jobs:
     film:
       runs-on: ubuntu-latest
       steps:
         - uses: ahmad3a4/repo-life@v1
   ```

2. Open the **Actions** tab, pick **repo-life** and press **Run workflow**.

3. Copy the snippet from the run's summary into your README. It looks like this:

   ```markdown
   [![The life of my repo](https://github.com/YOU/YOUR-REPO/raw/repo-life/repo-life.svg)](https://github.com/ahmad3a4/repo-life)
   ```

The SVG lives on its own `repo-life` branch, which only ever holds one commit, so updates never bloat your repo. If a branch with that name already has other work on it, the action stops and leaves it alone.

## How to read it

- **Each tile** is a file, or a bundle of small neighbours from the same directory.
- **Size** is bytes. Within any frame, twice the area means twice the code.
- **Colour** is the language.
- **Brightness** is how recently the tile changed.
- **The bars** along the bottom show how busy the project was. Film time is half calendar time and half commit count, so quiet years pass quickly but don't vanish.

Vendored code, lockfiles, images and other binaries are left out.

Here is React. Watch `src` turn into `packages`, and the new compiler move in near the end:

![Thirteen years of facebook/react in sixteen seconds](https://github.com/ahmad3a4/repo-life/raw/main/docs/react.svg)

**[See the gallery](https://github.com/ahmad3a4/repo-life/blob/main/docs/gallery.md)** for Rust, VS Code, Django, Go, Node.js and more.

## Options

All of them are optional. In the workflow, set them under `with:`. On the command line, `name`, `seconds`, `frames` and `cells` work as flags, such as `npx repo-life --seconds 10`.

| Input | Default | What it does |
|---|---|---|
| `name` | `owner/name` | Title on the card |
| `seconds` | `16` | Length of the loop |
| `frames` | `60` | How many moments of the history to show |
| `cells` | `240` | Most tiles to draw; fewer make a smaller file |
| `branch` | `repo-life` | Branch that holds the SVG |
| `file` | `repo-life.svg` | Name of the SVG |
| `token` | the workflow's own token | Used to read the repo and push the branch |

The action also sets three outputs: `file`, `url` and `changed`.

## How it works

Most treemaps rearrange themselves whenever sizes change, which makes them hard to follow as a film. repo-life works out one structure for the whole history and only moves the dividing lines, so tiles slide and resize but never swap places.

It reads about 60 snapshots of the history and compares file hashes between them instead of diffing every commit. That keeps big repos quick:

| Repo | Commits | Time, once cloned | SVG | Gzipped |
|---|---|---|---|---|
| sindresorhus/ky | 596 | 1.5 s | 259 KB | 41 KB |
| expressjs/express | 6,186 | 1.6 s | 434 KB | 73 KB |
| kubernetes/kubernetes | 144,471 | 5.5 s | 447 KB | 91 KB |
| rust-lang/rust | 352,615 | 10.6 s | 430 KB | 69 KB |

Measured on a 16-core Windows PC.

## Good to know

- GitHub pauses scheduled workflows in public repos after 60 days without activity. Press **Run workflow** to update by hand, or re-enable the schedule in the Actions tab.
- People who have animations turned off see a still of the latest state.
- Playback has been tested in Edge, Firefox and Safari. If it looks wrong in your browser, please [open an issue](https://github.com/ahmad3a4/repo-life/issues).

## Contributing

```sh
npm ci
npm test
npm run typecheck
```

There are no runtime dependencies, and it would be nice to keep it that way.

## License

[MIT](LICENSE)
