const MONO_THREAD_ATTACH = 'mono_thread_attach'
const KNOWN_RUNTIMES = [
    'libmonosgen-2.0.so',   // .NET MAUI / Xamarin.Android — most common, try first
    'libmono.so',           // older Xamarin.Android
    'libmonobdwgc-2.0.so',  // Unity (ELF / Android)
    'mono-2.0-bdwgc.dll',   // Unity (Windows)
    'mono.dll'              // legacy Xamarin / Windows Mono
];

let monoModule = null;

// Stage 1: look for a known runtime module by name.
for (let name of KNOWN_RUNTIMES) {
    let module = Process.findModuleByName(name);
    if (module) {
	monoModule = module;
	break;
    }
}

// Stage 2: resolve mono_thread_attach globally and map it back to its module.
// Note this fails on Android when the runtime is dlopened without RTLD_GLOBAL;
// it is kept as a cheap fallback for platforms where the global lookup works.
if (!monoModule) {
    const monoThreadAttach = Module.findGlobalExportByName(MONO_THREAD_ATTACH)
    if (monoThreadAttach) monoModule = Process.findModuleByAddress(monoThreadAttach)
}

// Stage 3: sweep every mapped module and take the first one exporting
// mono_thread_attach. This is the stage that actually rescues Android, where
// the Mono library may have an unexpected name and is not RTLD_GLOBAL.
if (!monoModule) {
    for (let module of Process.enumerateModules()) {
	if (module.findExportByName(MONO_THREAD_ATTACH)) {
	    monoModule = module;
	    break;
	}
    }
}

if (!monoModule) {
    throw new Error(
	'No Mono runtime module found (tried modules: ' + KNOWN_RUNTIMES.join(', ') +
	'; plus a global-export lookup and a full module sweep for ' + MONO_THREAD_ATTACH + '). ' +
	'A CoreCLR-mode .NET app (libcoreclr.so) has no mono_* exports and cannot be instrumented by this library.'
    )
}

export default monoModule
