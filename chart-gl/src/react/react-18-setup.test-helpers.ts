// Setup file of the react-18 test project (vite.config.ts).
//
// React 18's development build sends errors that it catches (for example, an effect that throws
// on the way to an error boundary) through a fake DOM event, so that the browser reports them as
// uncaught without interrupting React. That relies on the browser reporting a listener's
// exception to window `error` listeners instead of throwing it. Vitest sets happy-dom's
// `disableErrorCapturing`, so the exception escapes dispatchEvent and corrupts React's state.
//
// React 18 chooses that mechanism once, when react-dom loads, and only if
// `document.createEvent` exists. Loading react-dom here with it hidden selects the try/catch
// version that React's production build uses; the tests' later imports share this module
// instance. React 19 has no such mechanism.

// Tests that run in the node environment (server rendering) have no document: nothing to do.
if (typeof document !== 'undefined') {
  // An own property shadows the inherited method until it is deleted.
  Object.defineProperty(document, 'createEvent', { configurable: true, value: undefined });
  try {
    await import('react-dom');
    await import('react-dom/client');
  } finally {
    Reflect.deleteProperty(document, 'createEvent');
  }
  if (typeof document.createEvent !== 'function') throw new Error('document.createEvent was not restored');
}
