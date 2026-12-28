# Peer dependencies and pinned versions

## Peer dependencies

**`obsidian`, `@codemirror/state`, `@codemirror/view`, `@lezer/common` and `@obsidian-typings/obsidian-public-latest` are `peerDependencies`, and each is also a `devDependency` for this package's own build.** Their types cross the API boundary, and their classes are nominal through protected and private members, so a consumer must see the SAME copy this package compiled against. As regular dependencies they did not: a plugin whose own `obsidian` resolved below this package's range got a second copy nested at `node_modules/@mnaoumov/obsidian-lib/node_modules/obsidian`, and its `tsc` failed with `Type 'App' is missing the following properties from type 'App'`. As peers, the same mismatch is an `ERESOLVE` at install time that names both ranges. npm installs a missing peer by itself, so a consumer that declares none of them still gets one copy. The peer ranges are caret ranges (`^6.7.6`, not `6.7.6`) on purpose: an exact peer would refuse every consumer on the next `obsidian`, whose own peer pins move. The exact pins below are the `devDependencies` this package is built and tested against. `@lezer/common` joined them when `src/codemirror/incremental-parse-state-field.ts` put its `Parser`, `Tree` and `TreeFragment` in a public signature: a consumer hands in a parser built on its own copy, and `Tree.cursor()` returns a class with private members, so two copies do not type-check against each other. Its runtime is still Obsidian's, since the plugin builder keeps it external.

## Pinned runtime versions

An **exact** version (no `^`) is how a dependency is held back here, and each one has a reason and a trigger:

| Package | Pin | Why | Upgrade when |
| --- | --- | --- | --- |
| `@codemirror/state` | `6.7.6` | `obsidian`'s `peerDependencies` names this exact version. A second copy in the tree means two CodeMirror state instances at runtime. | `obsidian` names a different version. |
| `@codemirror/view` | `6.43.13` | Same: `obsidian` peer-pins it exactly. | Same as above. |
| `@lezer/common` | `1.5.2` | Must match the copy Obsidian bundles at runtime: `app.js` registers `'@lezer/common'` in the module map it hands to plugins, so our copy is types-only and a newer pin declares API the runtime lacks. Nothing else in the tree depends on it, so npm cannot detect or correct a mismatch. Verified against Obsidian `1.13.4`, and again against `1.14.4` when `1.5.3` published, against `1.15.0` when `1.5.4` published, and against `1.15.1` when `1.5.7` published. | `npm view @lezer/common version` moves past `1.5.7`, the newest publish already re-examined. That is the cue to re-derive what Obsidian bundles, not proof the pin is stale. |

**The CodeMirror pins move with `obsidian`, in the same commit, and so do the four peer floors whenever `src/` starts needing the newer API.** `obsidian` `1.14.4` peer-pins `@codemirror/state` `6.7.6` and `@codemirror/view` `6.43.13`, and that is what is installed here, beside `obsidian: ^1.14.4`. The pins were once left behind while the spec was `^1.13.1` and the lockfile held `1.13.1`: once `1.14.4` was on npm, any install that re-resolved `obsidian` failed on `peer @codemirror/state@"6.7.6" from obsidian@1.14.4`, and only the lockfile kept the tree installable. Compare `node -e "console.log(require('obsidian/package.json').peerDependencies)"` against the pins after every `obsidian` bump. `npm ls @codemirror/state` then shows one copy, except the one nested under `eslint-plugin-obsidianmd`, whose exact `obsidian@1.12.3` dependency is lint-time only and not ours to fix.

**`@lezer/common` is settled by reading the bundle**, since `obsidian` declares no `@lezer/*` version. The bundle carries no version string, so diff the `dist` of candidate versions (`npm pack @lezer/common@<v>`) and grep `app.js` for what distinguishes them. Against Obsidian `1.15.0` and `1.15.1` the markers still land on `1.5.2`:

| Marker in `app.js` | Introduced in |
| --- | --- |
| `NodeProp`'s `combine` field; overlay `depth++` after `materialize` | `1.3.0` |
| `-4 == size` (`SpecialRecord.LookAhead`) accepted in the skipped-node scan | `1.4.0` |
| `IterMode.EnterBracketed = 16`; `MountedTree.bracketed` | `1.5.0` |
| `nextChild`'s bracketed test in the `!mounted.overlay && mounted.bracketed && pos >= start` form | `1.5.1` |
| `StructureCursor.moveTo` guarding the advance with `cursor.to <= pos` | `1.5.2` |
| ABSENT from `1.15.0` and `1.15.1`: `StructureCursor`'s constructor adding `IterMode.ExcludeBuffers` to `IncludeAnonymous \| IgnoreMounts`, and `moveTo` comparing `cursor.to` against the offset-adjusted `p` instead of `pos` | `1.5.3` |
| ABSENT from `1.15.0`: `buildTree`'s `makeBalanced` subtracting the node `length` from a child's look-ahead (`positions[lastI] + last.length + lookAheadProp - length`), and repeat leaves taking a per-group look-ahead instead of `lookAheadAtStart` | `1.5.4` |

A single value can serve as the pin because this package targets the latest Obsidian only. After moving it, run `npm run build` and `src/editor.obsidian.integration.test.ts`.
