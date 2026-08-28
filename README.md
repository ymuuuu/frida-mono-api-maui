# frida-mono-api-maui

A standalone Frida 17 Mono API for .NET MAUI / Xamarin Android. ESM source, no
build step, zero runtime dependencies.

Three layers in one package:

1. **`MonoApi`** — a table of 787 `mono_*` C export names, resolved from the
   app's Mono runtime module at import (`src/mono-api.js`); the 69 entries
   with a declared signature become callable native wrappers, the rest are
   stubs that throw when called (adding a signature to the table is how an
   unwired export gets enabled).
2. **`MonoApiHelper`** — convenience layer (`src/mono-api-helper.js`):
   name-based class/method/field lookup (nested-type-aware), `RuntimeInvoke`
   with a real exception slot, GC-handle helpers, `StringToUtf8` that frees its
   buffer via `mono_free`, managed-method hooking.
3. **`MonoApiMauiHelper`** — MAUI-specific helpers
   (`src/mono-api-maui-helper.js`):
   - `ClassGetName` / `MethodGetName` / `FieldGetName` — convenience aliases of
     the `MonoApiHelper` implementations, so callers holding only
     `MonoApiMauiHelper` do not need both imports.
   - Managed-delegate introspection: `DelegateGetMethod`,
     `DelegateGetMethodPtr`, `DelegateGetTarget`, `CompileMethod` (see
     *Delegate layout* below).
   - `GetCallbackField(validatorInstance)` — lazily resolves
     `<Callback>k__BackingField` on a validator instance's runtime class, with
     a per-class cache.

`ExNativeFunction` (a small MIT class, originally the `frida-ex-nativefunction`
npm package) is inlined as `src/ex-native-function.js`; the dependency was
removed. Upstream's module-load-time `global.ExNativeFunction` assignment
threw on Frida 17 (`global` is not defined there) and had no reader.

## Delegate layout

`MonoApiMauiHelper` walks the `MonoDelegate` struct. The ARM64 field order was
confirmed at runtime against .NET 9 Mono by dumping `System.Delegate` field
offsets via `mono_class_get_fields` + `mono_field_get_offset`:

    +0x10 method_ptr
    +0x18 invoke_impl
    +0x20 target
    +0x28 method

This matches `struct _MonoDelegate` in `mono/metadata/object-internals.h` in
both `mono/mono` main and `dotnet/runtime` release/9.0. The offsets are
derived from `Process.pointerSize`, so 32-bit ABIs work too.

## Load-time requirements

Importing this library has side effects:

- It locates the Mono runtime module (known module names, then a global-export
  lookup, then a sweep of every mapped module for `mono_thread_attach`).
- It constructs 69 native function wrappers: of the 787 `mono_*` table
  entries, only those with a declared signature become wrappers — the rest
  are stubs that throw when called.
- It attaches the calling thread to the Mono root domain.

Therefore it **cannot** be imported at agent load during a spawn: at agent
load, the Mono runtime module is not mapped yet (verified against a .NET MAUI
9 Android app).

Note also that this library is consumed as bundled sources: there is no
single-file build to drop into a raw agent, so the agent must be built with
frida-compile or another bundler (esbuild, rollup, ...). A raw Frida agent
has no module resolver and can neither `import()` nor `require()` a path by
itself.

With frida-compile, poll for the runtime, then require the library inside
the callback:

```javascript
function whenMonoReady(cb) {
  const timer = setInterval(() => {
    if (Process.findModuleByName('libmonosgen-2.0.so') === null) return
    clearInterval(timer)
    cb()
  }, 50)
}

whenMonoReady(() => {
  const { MonoApiHelper, MonoApiMauiHelper } = require('frida-mono-api-maui')
  // ... use the library here
})
```

A bundler with code splitting can keep `await import('frida-mono-api-maui')`
inside an async callback instead of the `require`.

An alternative exercised against a live .NET MAUI 9 app: bundle with a
static top-level import (`esbuild agent.js --bundle --format=iife
--platform=neutral`) and delay loading the whole agent script until the Mono
runtime is up, rather than delaying the import inside the agent — it
satisfies the same constraint without needing a lazy import.

If the module is mapped but `mono_jit_init` has not created the root domain
yet, importing raises a catchable JS error — retry later.

A CoreCLR-mode .NET app (`libcoreclr.so`) exposes no `mono_*` symbols and is
out of scope for this library. Mono is still the default for .NET 9 Android.

## Usage

```javascript
// after the lazy import above
const method = MonoApiMauiHelper.DelegateGetMethod(funcInstance)
const entry = MonoApiMauiHelper.CompileMethod(method)
Interceptor.attach(entry, {
  onLeave: retval => { retval.replace(ptr(1)) }
})
console.log(`hooked method name = ${MonoApiMauiHelper.MethodGetName(method)}`)
```

## Install

This package is not published to a registry, and installing from git does not
work out of the box: npm 12 (verified on 12.0.2) defaults `allow-git` to
`"none"` and refuses git specs outright with `npm error code EALLOWGIT`. The setting accepts only
`all`, `none` or `root` — there is no per-package allowlist — so installing
from git requires `--allow-git=root`, an all-or-nothing grant.

Two practical options:

1. Vendor the sources into your agent project and import them relatively.
2. Clone the repository and consume it as a local path, e.g.
   `npm i /path/to/frida-mono-api-maui`.

## Changelog

### Unreleased

An audit of this repository turned up 18 issues. Each one was checked against a
live .NET MAUI 9 app on an arm64 Android device before anything was changed.
Fifteen are fixed, one is partly fixed, one was left alone on purpose, and one
turned out not to be a bug at all.

Fixed:

- `RuntimeInvoke` no longer swallows managed exceptions. It passed `NULL` as the
  exception out-parameter and then checked `NULL.isNull()`, which is always
  true, so a method that threw looked exactly like one that returned null. It
  now allocates a real slot and throws with the exception's class name.
- Delegate offsets are derived from `Process.pointerSize` instead of being
  hardcoded for 64-bit, so 32-bit ABIs work. The field order was confirmed at
  runtime, not from memory — the values in the code were already right.
- `ClassFromName` handles nested types. It used to split on the last dot, which
  gives Mono a namespace it rejects.
- `StringToUtf8` frees its buffer. It leaked on every call, and `g_free` — the
  function the table expected to free it — is not exported by the Mono runtime
  at all. `mono_free` is, and is now wired up.
- GC handles work. `mono_gchandle_new`, `_get_target` and `_free` had no
  signatures, so callers could not pin a managed object across a collection.
- Runtime discovery knows more library names and, failing those, sweeps every
  mapped module. The old fallback searched the global symbol scope, which
  Android never populates for the Mono runtime.
- Importing the library can no longer crash the process. If the runtime is
  mapped but has no root domain yet, you get a catchable JS error instead of
  `mono_thread_attach(NULL)`.
- Zero runtime dependencies. `frida-ex-nativefunction` is inlined; its
  module-load-time `global.ExNativeFunction` assignment threw on Frida 17.
- `package.json` declares `"type": "module"`, `LICENSE` carries the upstream
  notices instead of a dangling path, and `src/mono-api.js` is normalised to LF.
- The MAUI string helpers are aliases now, not copies.

Not fixed, on purpose:

- Installing from git still needs `--allow-git=root` (see Install above). That
  is a distribution decision, not a bug.
- Importing still has side effects. An explicit `init()` would fix that
  properly, but it breaks the API, so the constraint is documented instead.

Not a bug:

- `module.findExportByName()` is current Frida 17 API. Only the static
  `Module.findExportByName()` was removed.

## Credits

- [@freehuntx](https://github.com/freehuntx) — original `frida-mono-api`; also
  `frida-ex-nativefunction`, now inlined as `src/ex-native-function.js`.
- [GoSecure](https://github.com/GoSecure) — `extra` branch additions consumed
  by the Xamarin tooling.
- This standalone fork — [@ymuuuu](https://github.com/ymuuuu).

## License

MIT — see `LICENSE`.
