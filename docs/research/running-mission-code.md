# Running code written by mission authors

Research for [issue 153](https://github.com/ki-zeitalter/k-bot/issues/153), December 2026. Facts and trade-offs only; the tickets it blocks decide.

How each statement is backed:

- **[M]** measured for this note (setup at the end)
- **[S]** read in the primary source that is linked
- **[E]** only a search excerpt or a secondary source
- **[J]** my own reasoning or general knowledge, not checked against a source

## In short

- **Only an interpreter in WebAssembly (QuickJS) offers everything the ticket asks about at once**: no access to the page, synchronous calls, an endless loop stopped from within, repeatable results, saving running code, and the same behaviour in Node. The price is slow computation: 10 to 20 times slower than native in our one test.
- **Many small calls are not a problem for it.** One event handler that calls four actions on objects costs about 1 to 5 µs, depending on the library. A Simulation Step at 60 per second has 16,700 µs.
- **A Web Worker alone does not isolate.** It keeps the page's origin, so it can read the game's IndexedDB and send requests as the game.
- **A sandboxed iframe isolates well but cannot reliably stop an endless loop.** In Chromium, one looping frame also blocked every other sandboxed frame, including a new one made after removing it. A Worker _inside_ the iframe can be stopped.
- **Iframe and Worker can only be called asynchronously** in the normal case, so results arrive in a later step unless the whole Simulation moves in there too.
- **TypeScript and completion work in the browser with every option**, because types are removed before the code runs.

## Comparison

|                             | Sandboxed iframe                                                                    | Web Worker                                                         | QuickJS in WebAssembly                                                       |
| --------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| **Can reach**               | Not the page, cookies or storage. Can send network requests unless a CSP forbids it | Not the page. Can use IndexedDB and `fetch` with the game's origin | Only the functions we hand in                                                |
| **Endless loop**            | No reliable stop                                                                    | `terminate()`; everything in that Worker is lost                   | Interrupt handler; the interpreter stays usable. Some slow built-ins overrun |
| **Small calls**             | up to about 0.1 ms per round trip                                                   | about 0.035 ms per round trip                                      | about 0.0003 to 0.001 ms per call                                            |
| **Synchronous**             | No                                                                                  | No, except with `SharedArrayBuffer` and special headers            | Yes, both directions                                                         |
| **Same input, same result** | Clock, random numbers and message timing have to be tamed                           | As iframe                                                          | Yes, once clock and random numbers are replaced                              |
| **Save running code**       | No                                                                                  | No                                                                 | Yes with `quickjs-wasi`; no function for it in `quickjs-emscripten`          |
| **Error position**          | Browser stack, format differs per browser                                           | As iframe                                                          | File, line and column                                                        |
| **Runs in Node**            | No, needs a browser                                                                 | Only through Node's own, different Worker                          | Yes, same code and same WebAssembly file                                     |
| **Computing speed**         | Native                                                                              | Native                                                             | fib(25): 6.5 to 13 ms instead of 0.65 ms                                     |
| **Download**                | None                                                                                | None                                                               | about 320 kB gzipped (`quickjs-wasi`)                                        |

Call costs, stop behaviour, reach and speed are [M]; the rest is explained below.

## Sandboxed iframe

**Isolation.** Without `allow-same-origin`, the frame gets an opaque origin, which blocks cookies and `localStorage` [[S, HTML standard]](https://github.com/whatwg/html/blob/main/source). Never combine `allow-scripts` and `allow-same-origin` for a page of our own origin: the content could then remove its own sandbox [[S, MDN]](https://github.com/mdn/content/blob/main/files/en-us/web/html/reference/elements/iframe/index.md). We confirmed that the parent document, cookies, `localStorage` and IndexedDB were all refused. A `no-cors` request to a server still went out; the policy `default-src 'none'` in the frame stopped it [M].

**Endless loop.** This depends on the browser running the frame in its own process:

- Desktop Chromium has done so since version 127; Android only in some cases [[S, Chromium]](https://github.com/chromium/chromium/blob/main/docs/process_model_and_site_isolation.md).
- WebKit's setting for putting cross-origin frames in another process is off by default in its source [[S]](https://github.com/WebKit/WebKit/blob/main/Source/WTF/Scripts/Preferences/UnifiedWebPreferences.yaml).
- Firefox reportedly keeps `srcdoc` sandboxes in the page's process [[E, a developer's tests]](https://github.com/allpurposemachines/hypermap/issues/36). There, a loop would presumably freeze the whole game [J].

In full Chromium 161 the page itself kept running during the loop. But the other sandboxed frame stopped answering, and after we removed the looping frame, a new frame did not answer within 4 seconds either [M].

**Worker inside the iframe.** This combination worked: requests and IndexedDB were refused, and the page's frame stopped the looping Worker with `terminate()` [M]. It is the strongest option with native speed, but calls stay asynchronous.

## Web Worker

**Isolation.** No DOM and no `localStorage`, but `fetch` and IndexedDB are available [[S, MDN]](https://github.com/mdn/content/blob/main/files/en-us/web/api/web_workers_api/functions_and_classes_available_to_workers/index.md). Ours read a file from the game's server and opened its IndexedDB [M]. That matters once Mission sharing brings logins or stored progress. Deleting globals by hand inside the Worker is easy to get wrong [J].

**Endless loop.** `terminate()` stops the Worker at once [[S, MDN]](https://github.com/mdn/content/blob/main/files/en-us/web/api/worker/terminate/index.md). With all object code in one Worker, one bad object takes the others' state with it. One Worker per object avoids that, at the price of more messages [J].

**Synchronous calls** need `SharedArrayBuffer`, which needs two special response headers (COOP and COEP) [[S, MDN]](https://github.com/mdn/content/blob/main/files/en-us/web/api/window/crossoriginisolated/index.md). Then the Worker can wait for the page (0.03 ms per call). The page may not wait: `Atomics.wait` throws there. It can only spin in a loop, at 0.008 ms per call [M].

**The other way round:** run the whole Simulation in the Worker, next to the object code. Calls are then plain function calls, and Rendering receives state by message. ADR 0002 makes that possible, since the Simulation uses no browser APIs. But then object code is not separated from the Simulation, and saving, repeatability and reach stay unsolved [J].

## QuickJS in WebAssembly

QuickJS is a small JavaScript engine written in C. Figma runs its plugins in it, after security holes in a first approach that shared the browser's engine between its own code and plugin code [[E]](https://www.figma.com/blog/an-update-on-plugin-security/).

Two libraries matter, both MIT licensed:

|                                  | `quickjs-emscripten` 0.32.0             | `quickjs-wasi` 3.12.0                                 |
| -------------------------------- | --------------------------------------- | ----------------------------------------------------- |
| Age                              | Established; last release February 2026 | Repository created March 2026; last release this week |
| Engine                           | Original QuickJS or the fork quickjs-ng | quickjs-ng                                            |
| Save and restore                 | Not offered                             | Main feature                                          |
| Event handler with four actions  | 4.5 to 5 µs                             | 1.1 µs in Node, 0.95 µs in Chromium                   |
| 32 MB memory limit               | Did not hold: grew to 2 GB              | Held                                                  |
| Replace clock and random numbers | By overwriting them in the guest        | Built-in option                                       |

**Isolation.** Neither library gives the code any host function by default. We listed the globals: only the JavaScript language, no `fetch`, `window` or `process` [M]. The remaining risk is what our own functions allow, and bugs in the engine [J].

**Endless loops and memory**, with a budget of 20 ms and 32 MB [M]:

- Plain loops, loops hiding in `try`/`catch`, slow regular expressions and endless promise chains stopped after 20 to 21 ms, and the interpreter could be used again.
- **Gap:** turning a huge array into a string ran for 380 to 480 ms, because the handler is not asked during that built-in. This is a known open problem ([issue 219](https://github.com/justjake/quickjs-emscripten/issues/219)).
- **Gap:** in `quickjs-emscripten` the memory limit does not count large blocks ([issue 271](https://github.com/justjake/quickjs-emscripten/issues/271)).
- In `quickjs-emscripten`, endless recursion surfaced as an error of the _host_, not of the guest. After several such failures in one shared engine, creating a new context crashed. A fresh engine per Mission avoids carrying damage over.
- A time budget is itself not repeatable: a slow computer interrupts earlier. Counting calls of the interrupt handler instead of milliseconds would be [J].

**Cost of calls** [M]:

|                                      | `quickjs-emscripten` | `quickjs-wasi` |
| ------------------------------------ | -------------------- | -------------- |
| Game calls a function in object code | 0.44 µs              | 0.24 µs        |
| Object code calls an action          | 0.97 µs              | 0.25 µs        |
| 100 events in one call, as JSON      | 63 µs                | 63 µs          |

So 1,000 handlers with four actions each take roughly 1 ms per step with `quickjs-wasi` and 4.5 ms with `quickjs-emscripten`. Batching events as JSON gains little. Heavy computing, such as path finding, belongs in the game and should be offered as an action [J].

**Repeatable results.** With a fixed clock and fixed random source, two runs gave identical output [M]. WebAssembly itself leaves only a few things open, mainly the bits of NaN values, threads and resource limits [[S]](https://github.com/WebAssembly/design/blob/main/Nondeterminism.md). QuickJS even brings its own `Math.sin` and similar, so these should agree in every browser [J, not tested in Firefox or Safari].

That is not true of the Simulation's own TypeScript: the language standard does not specify `Math.sin`, `Math.pow` and others exactly [[S]](https://github.com/tc39/ecma262/blob/main/spec.html). About 4% of 60,000 such results differed between QuickJS and V8, the engine of Chrome and Node [M]. "Same input, same result" across browsers therefore needs care outside the object code too.

**Saving running code.** `quickjs-wasi` copies the interpreter's whole memory. We saved a function that was waiting in the middle at an `await`, restored it in a new interpreter, and it went on from there [M]. Saving took 0.4 ms, restoring 1 ms, and the data was 118 kB gzipped. Limits:

- Functions we hand in must be registered again by name after restoring [[S]](https://github.com/vercel-labs/quickjs-wasi).
- The copy contains the engine's memory layout and the old object code. A new engine version, or a corrected Mission, probably cannot use old saves [J].

The alternative for _every_ option: object code keeps its state in plain data that the game saves, and the code starts afresh on loading. Then a handler cannot be saved halfway, so waiting has to be an event ("wake me in 2 seconds") instead of `await` [J].

**One interpreter or many?** 100 separate `quickjs-wasi` interpreters took 42 ms to create and about 50 MB of memory [M]. One per object is affordable, and stops one object's code from changing another's globals.

## Other options

- **SES (Hardened JavaScript)** runs code in the page's own engine with frozen built-ins and no host functions [[S]](https://github.com/endojs/endo/blob/master/packages/ses/README.md). Calls are synchronous and native: 0.26 µs for the handler with four actions. `Date.now()` and `Math.random()` throw by default [M]. But it cannot stop an endless loop, because the code runs on the page's thread [J], and it changes the built-ins for the whole page.
- **ShadowRealm**, a planned language feature, is at stage 2.7 and not finished [[S]](https://github.com/tc39/proposal-shadowrealm). It would not stop endless loops either [J].
- **Lua in WebAssembly** (`wasmoon`) has a similar shape, but authors would lose TypeScript and its tools. Not measured.
- **`isolated-vm`** is for Node only and in maintenance mode [[S]](https://github.com/laverdet/isolated-vm). It cannot serve the browser.

**Combining:** QuickJS inside a Worker, with the Simulation beside it, keeps calls synchronous and adds `terminate()` as a last resort for the built-ins that overrun. The page then never freezes [J].

## Errors that point to the author's line

- QuickJS reports `siren.ts:6:3` for a runtime error, and line and column for a syntax error, using the file name we pass in [M].
- **How types are removed matters.** The TypeScript compiler deletes lines, so an error in line 6 was reported in line 4, and a source map is needed. Tools that keep the lines (`sucrase`, or type stripping that writes blanks, as `ts-blank-space` does) gave the right line without one [M].
- In a Worker or iframe, `new Function` with a `sourceURL` comment also names the file, but V8 counted two extra lines [M]. Other browsers format stacks differently [J].

## TypeScript and completion in the browser

Both work. A small type file describing the game's objects and events was enough for the TypeScript language service to offer `open` and `locked` after `self.`, and to report the misspelt event `"sean"` and the missing `fetch` [M, in Node with `@typescript/vfs`]. The same type file could later tell an AI assistant what exists [J].

|                    | Monaco (the editor of VS Code)                                           | CodeMirror 6                                                                  |
| ------------------ | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| TypeScript support | Built in; our type file goes in through `addExtraLib`                    | Highlighting built in; completion and errors through `@valtown/codemirror-ts` |
| Gzipped size       | about 750 kB for the largest editor file, plus 1.56 MB TypeScript Worker | about 170 kB, plus about 1.65 MB if TypeScript is added                       |
| Notes              | Uses Workers, so typing stays smooth; no mobile support                  | Can run TypeScript in a Worker; starts without it                             |

The sizes are [M]. Only the Mission Editor needs them; the game needs neither if a Mission contains the finished JavaScript next to the source. Removing types took 0.8 ms per object with the full compiler; `sucrase` does it in 48 kB gzipped but checks nothing [M].

## Questions for the deciding tickets

1. May object code wait in the middle (`await wait(2)`)? If so, saving needs memory copies, and that means `quickjs-wasi`.
2. Must saves survive a new version of the game or of the Mission? That speaks for plain data and against memory copies.
3. How repeatable must results be: in one browser (enough for tests), or across browsers (replays, shared high scores)?
4. Is a young library acceptable for the core of the game? A thin interface of our own around it would keep `quickjs-emscripten` as a fallback.
5. What happens to an object whose code was interrupted: switched off, or called again at the next event?

## How this was measured

Node 26.15 and Chromium 161 (Playwright, headless) on Linux, ARM, in a container; `ses` 2.4.1, `typescript` 6.0.3, `monaco-editor` 0.58.0, `sucrase` 3.35.1. Call costs are the median of five runs of 10,000 to 50,000 calls. The frame test ran in full Chromium, where sandboxed frames had their own process; the plain headless build in its default setting froze the page instead. These are small tests on one machine: trust the order of magnitude, not the digits. Firefox and Safari were not tested, because only Chromium is available in the container.

Pages outside GitHub and npm could not be opened, so the standards, MDN and browser documents were read in their GitHub repositories, and Figma's posts only as search excerpts.
