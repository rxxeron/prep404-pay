// Renders the real .tsx screens in node:test: TypeScript compiles them on import, jsdom supplies the page.
import { afterEach } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
      for (const ext of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
        const url = new URL(specifier + ext, context.parentURL);
        if (/\.(tsx?|mjs|js|css|json)$/.test(url.pathname) && existsSync(url)) return { url: url.href, shortCircuit: true };
      }
    }
    // Next's own entry points (next/link) have no exports map, so Node needs the extension
    return next(/^next\/[\w-]+$/.test(specifier) ? `${specifier}.js` : specifier, context);
  },
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    if (url.endsWith('.json')) return { format: 'module', source: `export default ${readFileSync(fileURLToPath(url), 'utf8')}`, shortCircuit: true };
    if (!/\.tsx?$/.test(url)) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
      fileName: fileURLToPath(url),
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    });
    return { format: 'module', source: outputText, shortCircuit: true };
  },
});

const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' });
for (const key of ['window', 'document', 'HTMLElement', 'Node', 'localStorage', 'sessionStorage']) {
  Object.defineProperty(globalThis, key, { value: key === 'window' ? dom.window : dom.window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement } = await import('react');
const { createRoot } = await import('react-dom/client');

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
/** What the QA account got: every staff call refused. */
export const refused = () => json(403, { error: 'forbidden', message: 'staff role required' });
export const answer = (body) => json(200, body);

// a page left mounted by a failed test can keep polling, and the run would never end
const mounted = new Set();
afterEach(async () => { for (const unmount of mounted) await unmount(); });

/** Mounts a component with `api(path)` as the server; `settle` waits for its debounced loads. */
export async function mount(Component, props, api) {
  globalThis.fetch = async (input, init) => api(String(input?.url ?? input), init);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const settle = (ms = 400) => act(() => new Promise((done) => setTimeout(done, ms)));
  const unmount = async () => {
    if (mounted.delete(unmount)) await act(async () => { root.unmount(); host.remove(); });
  };
  mounted.add(unmount);
  await act(async () => root.render(createElement(Component, props)));
  await settle();
  return {
    host,
    settle,
    text: () => host.textContent.replace(/\s+/g, ' '),
    button: (label) => [...host.querySelectorAll('button')].find((b) => b.textContent.includes(label)),
    click: async (el) => { await act(async () => el.click()); await settle(); },
    /** Sets a controlled input or select the way typing does. */
    fill: (el, value) => act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
      el.dispatchEvent(new dom.window.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    }),
    submit: (form) => act(async () => { form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })); }),
    setApi: (next) => { globalThis.fetch = async (input, init) => next(String(input?.url ?? input), init); },
    unmount,
  };
}
