/* Timer worker for the recorder's draw loop (not throttled in background tabs). Loaded as a same-origin file
   when the page's Content-Security-Policy does not allow blob: workers. */
var t = null
onmessage = function (e) {
  if (e.data === 'stop') { clearInterval(t); close() }
  else { clearInterval(t); t = setInterval(function () { postMessage(0) }, e.data) }
}
