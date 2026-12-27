/**
 * The JavaScript engine of the app does not have these, though Node does. Our own code may not use
 * them, or it fails on the phone after passing here.
 */
function forbid(owner: object, name: string) {
  const real = Reflect.get(owner, name) as (...args: unknown[]) => unknown;
  Reflect.set(owner, name, function (this: unknown, ...args: unknown[]) {
    const caller = new Error().stack?.split('\n')[2] ?? '';
    if (/\/(app|web)\/src\//.test(caller)) throw new TypeError(`${name} does not exist on the phone`);
    return real.apply(this, args);
  });
}
forbid(Array.prototype, 'toSorted');
forbid(Object, 'groupBy');
forbid(Map, 'groupBy');
