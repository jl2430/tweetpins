const statusEl = document.getElementById('status');
const phase2StatusEl = document.getElementById('phase2Status');
const startBtn = document.getElementById('startBtn') as HTMLButtonElement | null;
const stopBtn = document.getElementById('stopBtn') as HTMLButtonElement | null;
const exportTweetsBtn = document.getElementById('exportTweetsBtn') as HTMLButtonElement | null;
const exportBookmarksBtn = document.getElementById('exportBookmarksBtn') as HTMLButtonElement | null;
const clearBtn = document.getElementById('clearBtn') as HTMLButtonElement | null;

const delayMinMsInput = document.getElementById('delayMinMs') as HTMLInputElement | null;
const delayMaxMsInput = document.getElementById('delayMaxMs') as HTMLInputElement | null;
const stagnantLimitInput = document.getElementById('stagnantLimit') as HTMLInputElement | null;

type ExtensionStatus = {
  ok: boolean;
  status?: {
    running: boolean;
    state: string;
    message?: string;
    lastCursor: string | null;
    pages: number;
    tweets: number;
    bookmarks: number;
    updatedAt: string | null;
  };
  error?: string;
};

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

async function sendMessage<T>(message: any): Promise<T> {
  return await chrome.runtime.sendMessage(message);
}

interface ParentQueueStats {
  pending: number;
  fetched: number;
  failed: number;
}

async function refreshStatus(): Promise<void> {
  if (!statusEl) return;
  const res = (await sendMessage<ExtensionStatus>({ type: 'UI_GET_STATUS' })) as ExtensionStatus;
  if (!res.ok || !res.status) {
    statusEl.textContent = `Error: ${res.error || 'unknown'}`;
    return;
  }

  const s = res.status;

  statusEl.textContent = [
    `State: ${s.state}${s.running ? ' (running)' : ''}`,
    s.message ? `Message: ${s.message}` : null,
    `Pages: ${s.pages}`,
    `Tweets: ${s.tweets}`,
    `Bookmarks: ${s.bookmarks}`,
    `Cursor: ${s.lastCursor || '(null)'}`,
    `Updated: ${s.updatedAt || '(none)'}`,
  ]
    .filter(Boolean)
    .join('\n');

  if (startBtn) startBtn.disabled = s.running;
  if (stopBtn) stopBtn.disabled = !s.running;

  // Refresh Phase 2 status
  await refreshPhase2Status();
}

async function refreshPhase2Status(): Promise<void> {
  if (!phase2StatusEl) return;

  try {
    const res = await sendMessage<{ ok: boolean; stats?: ParentQueueStats }>({
      type: 'UI_GET_PARENT_QUEUE_STATS',
    });
    if (res.ok && res.stats) {
      const { pending, fetched, failed } = res.stats;
      phase2StatusEl.textContent = `Pending: ${pending} | Fetched: ${fetched} | Failed: ${failed}`;
    } else {
      phase2StatusEl.textContent = 'Queue stats unavailable';
    }
  } catch {
    phase2StatusEl.textContent = 'Error loading queue stats';
  }
}

function getStartOptions(): { delayMinMs: number; delayMaxMs: number; stagnantLimit: number } {
  const delayMinMsRaw = delayMinMsInput?.value ? Number(delayMinMsInput.value) : 2000;
  const delayMaxMsRaw = delayMaxMsInput?.value ? Number(delayMaxMsInput.value) : 5000;
  const stagnantLimitRaw = stagnantLimitInput?.value ? Number(stagnantLimitInput.value) : 4;

  const delayMinMs = clampNumber(Number.isFinite(delayMinMsRaw) ? delayMinMsRaw : 2000, 0, 120000);
  const delayMaxMs = clampNumber(Number.isFinite(delayMaxMsRaw) ? delayMaxMsRaw : 5000, 0, 120000);
  const stagnantLimit = clampNumber(Number.isFinite(stagnantLimitRaw) ? stagnantLimitRaw : 4, 1, 50);

  return {
    delayMinMs: Math.min(delayMinMs, delayMaxMs),
    delayMaxMs: Math.max(delayMinMs, delayMaxMs),
    stagnantLimit: Math.floor(stagnantLimit),
  };
}

startBtn?.addEventListener('click', async () => {
  const options = getStartOptions();
  await sendMessage({ type: 'UI_START', payload: { options } });
  await refreshStatus();
});

stopBtn?.addEventListener('click', async () => {
  await sendMessage({ type: 'UI_STOP' });
  await refreshStatus();
});


exportTweetsBtn?.addEventListener('click', async () => {
  await sendMessage({ type: 'UI_EXPORT', payload: { kind: 'tweets' } });
});

exportBookmarksBtn?.addEventListener('click', async () => {
  await sendMessage({ type: 'UI_EXPORT', payload: { kind: 'bookmarks' } });
});

clearBtn?.addEventListener('click', async () => {
  await sendMessage({ type: 'UI_CLEAR' });
  await refreshStatus();
});

setInterval(() => {
  void refreshStatus();
}, 1000);

void refreshStatus();
