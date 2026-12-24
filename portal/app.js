const keyForm = document.querySelector('#key-form');
const keyInput = document.querySelector('#key-label');
const issueBtn = document.querySelector('#issue-key-btn');
const keyResult = document.querySelector('#key-result');
const keyText = document.querySelector('#issued-key-text');
const copyBtn = document.querySelector('#copy-key-btn');
const copyStatus = document.querySelector('#copy-status');
const keyError = document.querySelector('#key-error');
const missingBuildBtn = document.querySelector('#missing-build-btn');
const downloadHint = document.querySelector('#download-hint');

if (missingBuildBtn && downloadHint) {
  missingBuildBtn.addEventListener('click', () => {
    downloadHint.hidden = false;
  });
}

keyForm?.addEventListener('submit', async event => {
  event.preventDefault();
  keyError.hidden = true;
  issueBtn.disabled = true;
  issueBtn.textContent = 'Đang tạo key…';

  try {
    const res = await fetch('api/issue-key.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: keyInput.value.trim() })
    });
    const data = await res.json();
    if (!res.ok || !data.ok || !data.key) {
      throw new Error(data.error || 'Không thể tạo Key VIP lúc này.');
    }
    keyText.textContent = data.key;
    keyResult.hidden = false;
    copyStatus.textContent = 'Mở MyStack → Cài đặt → dán vào ô Key VIP và bấm Lưu cài đặt.';
  } catch (err) {
    keyError.textContent = err.message;
    keyError.hidden = false;
  } finally {
    issueBtn.disabled = false;
    issueBtn.textContent = 'Tạo Key VIP ngay';
  }
});

copyBtn?.addEventListener('click', async () => {
  const val = keyText.textContent.trim();
  if (!val) return;
  try {
    await navigator.clipboard.writeText(val);
    copyBtn.textContent = 'Đã chép';
    copyStatus.textContent = 'Đã sao chép Key VIP vào clipboard.';
    setTimeout(() => {
      copyBtn.textContent = 'Sao chép';
    }, 1800);
  } catch {
    copyStatus.textContent = 'Hãy bôi đen và copy Key VIP ở trên.';
  }
});
