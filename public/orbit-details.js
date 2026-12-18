/* Keep the mobile jump link in sync if a promotion starts or ends on an open page. */
(() => {
  const amount = document.querySelector('.product-summary .price strong');
  const label = document.querySelector('.order-jump strong');
  if (!amount || !label) return;

  function syncAmount() {
    const next = 'R$ ' + amount.textContent.trim();
    if (label.textContent !== next) label.textContent = next;
  }
  syncAmount();
  new MutationObserver(syncAmount).observe(amount, {childList: true, characterData: true, subtree: true});
})();
