// Inlined, dependency-free copy of the ExNativeFunction class from the
// MIT-licensed npm package of the same name by @freehuntx (github.com/freehuntx),
// so this library has no runtime dependencies. The original's top-level
// assignment that published the class on the `global` object was dropped:
// Frida 17 defines `globalThis` but no `global` binding, so that line threw
// `ReferenceError: global is not defined` at module load, and nothing here
// ever read it.
class ExNativeFunction {
  constructor(address, retType = 'void', argTypes = [], abi = 'default') {
    const native = new NativeFunction(address, retType, argTypes, abi)

    native.address = address
    native.retType = retType
    native.argTypes = argTypes
    native.abi = abi

    native.nativeCallback = callback => {
      return new NativeCallback(callback, retType, argTypes, abi)
    }

    native.intercept = (options = {}) => {
      return Interceptor.attach(address, options)
    }

    native.replace = callback => {
      return Interceptor.replace(address, native.nativeCallback(callback))
    }

    return native
  }
}

export default ExNativeFunction
