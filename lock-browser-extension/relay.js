window.addEventListener('message', event => {
  if (event.source !== window || event.origin !== 'https://app.guesty.com') return;
  if (event.data?.type === 'OV_LOCK_HEALTH_ERROR_V1' && ['invalid_response', 'partial_collection', 'unlinked_lock', 'ambiguous_listing', 'request_failed'].includes(event.data.code)) {
    chrome.runtime.sendMessage({ type: 'collectionError', code: event.data.code }).catch(() => {});
    return;
  }
  if (event.data?.type !== 'OV_LOCK_HEALTH_V1') return;
  chrome.runtime.sendMessage({ type: 'readings', capturedAt: event.data.capturedAt, locks: event.data.locks }).catch(() => {});
});
