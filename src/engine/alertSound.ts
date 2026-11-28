import type { AlertSeverity } from './types.ts';

let audioCtx: AudioContext | null = null;

export function playRiskAlertChime(severity: AlertSeverity): void {
  try {
    const AudioContextCtor =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) return;
    if (!audioCtx) {
      audioCtx = new AudioContextCtor();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }

    const now = audioCtx.currentTime;
    const freqs =
      severity === 'critical'
        ? [880, 660, 880]
        : severity === 'emergency'
        ? [740, 587]
        : [587, 659];

    freqs.forEach((freq, i) => {
      if (!audioCtx) return;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = severity === 'critical' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      gain.gain.setValueAtTime(0.001, now + i * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.12, now + i * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.1);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.105);
    });
  } catch {
    // Ignore audio errors if blocked by browser autoplay policy
  }
}

export function dispatchBrowserRiskNotification(title: string, body: string): void {
  try {
    if (typeof Notification === 'undefined') return;
    if (Notification.permission === 'granted') {
      new Notification(title, {
        body,
        icon: '/pwa-192x192.png',
        tag: 'proguard-risk-alert',
      });
    }
  } catch {
    // Ignore notification restrictions in sandboxed iframes
  }
}
