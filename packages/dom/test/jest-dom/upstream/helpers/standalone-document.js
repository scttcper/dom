// Divergence from upstream: parse detached fixtures in the test environment's
// document so constraint validation runs without opening another window.
export function parseStandalone(htmlString) {
  const container = document.createElement('div')
  container.innerHTML = htmlString
  return container
}
