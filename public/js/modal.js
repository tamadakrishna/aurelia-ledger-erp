export function openModal({ title, bodyHtml, footerHtml = '', wide = false, onMount }) {
  const backdrop = document.getElementById('modal-backdrop');
  const dialog = document.getElementById('modal-dialog');
  dialog.classList.toggle('wide', Boolean(wide));
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = bodyHtml;
  const footer = document.getElementById('modal-footer');
  footer.innerHTML = footerHtml;
  dialog.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', closeModal);
  });
  dialog.querySelectorAll('[data-print-modal]').forEach((btn) => {
    btn.addEventListener('click', () => window.print());
  });
  backdrop.hidden = false;
  if (typeof onMount === 'function') onMount(dialog);
}

export function closeModal() {
  document.getElementById('modal-backdrop').hidden = true;
}
