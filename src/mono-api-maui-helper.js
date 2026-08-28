import MonoApi from './mono-api'
import MonoApiHelper from './mono-api-helper'

// MonoDelegate layout, derived from Process.pointerSize: the MonoObject header is two
// pointers wide, followed by one pointer-sized field each:
//   header (2 * ps)  MonoObject header (vtable, sync)
//   +0               method_ptr     (cached JIT entry, may be NULL pre-invoke)
//   +1               invoke_impl
//   +2               target         (captured `this`, NULL for static)
//   +3               method
// Field order confirmed at runtime on arm64 against .NET 9 Mono (libmonosgen-2.0.so) by
// dumping System.Delegate field offsets via mono_class_get_fields + mono_field_get_offset;
// matches struct _MonoDelegate in mono/metadata/object-internals.h (identical in mono/mono
// main and dotnet/runtime release/9.0).
const DELEGATE_METHOD_PTR_OFFSET = 2 * Process.pointerSize
const DELEGATE_TARGET_OFFSET     = 4 * Process.pointerSize
const DELEGATE_METHOD_OFFSET     = 5 * Process.pointerSize

// Per-class cache of the <Callback>k__BackingField handle on
// Xamarin.Android.Net.ServerCertificateCustomValidator (or whatever class wraps the
// user-supplied Func<...>). Keyed by class-pointer string.
const _callbackFieldCache = new Map()

const MonoApiMauiHelper = {
  // Convenience aliases onto the MonoApiHelper implementations, so callers
  // holding only MonoApiMauiHelper do not need to import MonoApiHelper as well.
  ClassGetName: MonoApiHelper.ClassGetName,
  MethodGetName: MonoApiHelper.MethodGetName,
  FieldGetName: MonoApiHelper.FieldGetName,

  // Managed-delegate introspection. `delegateInstance` is a MonoObject* whose
  // runtime class derives from MulticastDelegate (e.g. Func<...>, Action<...>).
  DelegateGetMethod: delegateInstance => delegateInstance.add(DELEGATE_METHOD_OFFSET).readPointer(),
  DelegateGetMethodPtr: delegateInstance => delegateInstance.add(DELEGATE_METHOD_PTR_OFFSET).readPointer(),
  DelegateGetTarget: delegateInstance => delegateInstance.add(DELEGATE_TARGET_OFFSET).readPointer(),

  // Thin wrapper. Returns the JIT-compiled native entry of a MonoMethod*.
  // mono_compile_method is the canonical way to obtain the address Frida's
  // Interceptor.attach needs in order to instrument a managed method.
  CompileMethod: mono_method => MonoApi.mono_compile_method(mono_method),

  // Lazily resolves the <Callback>k__BackingField on a validator instance's runtime
  // class. Caches by class pointer so we only do the lookup once per class. Returns
  // a NativePointer (the field handle) — or NULL if the field doesn't exist on this
  // class (in which case the caller should log and fall through).
  GetCallbackField: validatorInstance => {
    const klass = MonoApiHelper.ObjectGetClass(validatorInstance)
    const key = klass.toString()
    if (_callbackFieldCache.has(key)) return _callbackFieldCache.get(key)
    const field = MonoApiHelper.ClassGetFieldFromName(klass, '<Callback>k__BackingField')
    _callbackFieldCache.set(key, field)
    return field
  }
}

export default MonoApiMauiHelper
