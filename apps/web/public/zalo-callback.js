/** Purpose: Relay Zalo OAuth v4 callback parameters from the redirect page back to the active Pumo window under strict CSP. */
(
  /** Parses Zalo OAuth query parameters and hands them off via postMessage, BroadcastChannel and localStorage. @returns No value. */
  function completeZaloCallback() {
    var storageKey = 'pumo:zalo-oauth-result';
    var pendingKey = 'pumo:zalo-oauth-pending';
    var channelName = 'pumo-zalo-oauth';
    var params = new URLSearchParams(window.location.search);
    var payload = {
      type: 'pumo-zalo-oauth',
      code: params.get('code') || '',
      state: params.get('state') || '',
      error: params.get('error') || '',
      errorDescription: params.get('error_description') || '',
      ts: Date.now(),
    };

    try {
      window.history.replaceState(null, '', window.location.pathname);
    } catch {
      // Ignore history scrub error.
    }

    var fallbackRoute = '#/login';
    try {
      var pendingRaw = window.sessionStorage.getItem(pendingKey);
      if (pendingRaw) {
        var pending = JSON.parse(pendingRaw);
        if (pending && pending.mode === 'link') {
          fallbackRoute = '#/account';
        }
      }
    } catch {
      // Ignore storage access error.
    }

    var basePath = window.location.pathname.replace(
      /\/zalo-callback(?:\.html)?\/?$/i,
      '/',
    );
    var targetUrl = new URL(
      basePath + fallbackRoute,
      window.location.origin,
    ).toString();

    var hasPayload = Boolean(payload.code || payload.state || payload.error);
    if (!hasPayload) {
      window.location.replace(targetUrl);
      return;
    }

    var closeButton = document.getElementById('close-btn');
    if (closeButton) {
      closeButton.addEventListener(
        'click',
        /** Closes the popup window when clicked by the user. @returns No value. */
        function onCloseClick() {
          window.close();
        },
      );
    }

    var delivered = false;
    var channel = null;

    /** Closes the active BroadcastChannel safely if open. @returns No value. */
    function closeChannel() {
      if (!channel) return;
      try {
        channel.onmessage = null;
        channel.close();
      } catch {
        // Ignore BroadcastChannel close error.
      }
      channel = null;
    }

    /** Updates the popup UI and attempts to close the popup once the main Pumo window receives the result. @returns No value. */
    function markDeliveredToMainWindow() {
      if (delivered) return;
      delivered = true;
      closeChannel();
      try {
        window.close();
      } catch {
        // Ignore popup close restriction.
      }
      var titleEl = document.getElementById('title');
      var messageEl = document.getElementById('message');
      if (titleEl) {
        titleEl.textContent = 'Đã gửi xác nhận về Pumo';
      }
      if (messageEl) {
        messageEl.textContent =
          'Xác thực Zalo đang được hoàn tất trên cửa sổ Pumo chính. Bạn có thể đóng cửa sổ này.';
      }
      if (closeButton) {
        closeButton.hidden = false;
      }
    }

    try {
      window.localStorage.setItem(storageKey, JSON.stringify(payload));
    } catch {
      // Ignore storage quota or private-mode restriction.
    }

    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(channelName);
        channel.onmessage =
          /** Listens for handoff acknowledgement from the main Pumo window. @param event Broadcast message event. @returns No value. */
          function onChannelMessage(event) {
            if (
              event &&
              event.data &&
              event.data.type === 'pumo-zalo-oauth-ack'
            ) {
              markDeliveredToMainWindow();
            }
          };
        channel.postMessage(payload);
      }
    } catch {
      // Ignore BroadcastChannel error.
    }

    var notifiedOpener = false;
    if (window.opener && !window.opener.closed) {
      try {
        window.opener.postMessage(payload, window.location.origin);
        notifiedOpener = true;
      } catch {
        // Ignore cross-origin postMessage restriction.
      }
    }

    if (notifiedOpener) {
      markDeliveredToMainWindow();
      return;
    }

    window.setTimeout(
      /** Checks whether an open Pumo tab consumed the callback; falls back to same-tab navigation on mobile. @returns No value. */
      function checkDeliveryOrFallback() {
        if (delivered) return;
        var consumedByMainTab;
        try {
          consumedByMainTab = window.localStorage.getItem(storageKey) === null;
        } catch {
          consumedByMainTab = false;
        }
        closeChannel();
        if (consumedByMainTab) {
          markDeliveredToMainWindow();
          return;
        }
        window.location.replace(targetUrl);
      },
      650,
    );
  }
)();
