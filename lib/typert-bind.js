// lib/typert-bind.js —— 把 `@Remote` 装饰器用在普通 JS 类上（等价于 tsc 的装饰器输出）。
// 单独成文件是为了可单测（测试可注入语义相同的假装饰器）。

export const REMOTE_INITIALIZERS = Symbol.for("dsh-novel-adult.remote.initializers");

export function bindRemoteMethods(klass, names, decorate) {
  const initializers = [];
  const proto = klass.prototype;
  for (const [method, exportName] of Object.entries(names)) {
    const context = {
      kind: "method",
      name: method,
      static: false,
      private: false,
      access: { has: (object) => method in object, get: (object) => object[method] },
      addInitializer(fn) {
        if (typeof fn === "function") initializers.push(fn);
      },
      metadata: undefined,
    };
    const result = decorate(method, exportName ?? method)(proto[method], context);
    if (typeof result === "function") proto[method] = result;
  }
  Object.defineProperty(klass, REMOTE_INITIALIZERS, { value: initializers });
}

export function runRemoteInitializers(instance) {
  const initializers = instance?.constructor?.[REMOTE_INITIALIZERS] ?? [];
  for (const initializer of initializers) initializer.call(instance);
}
