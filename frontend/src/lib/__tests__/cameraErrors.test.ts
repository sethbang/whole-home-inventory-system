import { describe, expect, it } from 'vitest';
import { describeCameraError } from '../cameraErrors';

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1';
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

const denied = new DOMException('denied', 'NotAllowedError');

describe('describeCameraError', () => {
  it('gives iPhone installed-app steps for a refusal', () => {
    const { message, steps } = describeCameraError(denied, {
      userAgent: IPHONE_SAFARI,
      standalone: true,
    });
    expect(message).toMatch(/denied/i);
    const all = steps.join('\n');
    expect(all).toContain('Open iOS Settings');
    expect(all).toContain('Scroll down to WHIS');
  });

  it('gives Chrome-on-iPhone steps', () => {
    const { steps } = describeCameraError(denied, {
      userAgent: IPHONE_CHROME,
      standalone: false,
    });
    const all = steps.join('\n');
    expect(all).toContain('Open iOS Settings');
    expect(all).toContain('Chrome');
    expect(all).not.toContain('WHIS');
  });

  it('gives Safari-on-iPhone steps', () => {
    const { steps } = describeCameraError(denied, {
      userAgent: IPHONE_SAFARI,
      standalone: false,
    });
    expect(steps.join('\n')).toContain('Safari');
  });

  it('treats the legacy PermissionDeniedError as a refusal', () => {
    const { steps } = describeCameraError(
      { name: 'PermissionDeniedError' },
      { userAgent: ANDROID_CHROME, standalone: false },
    );
    expect(steps.length).toBeGreaterThan(0);
  });

  it('gives browser steps elsewhere', () => {
    const { message, steps } = describeCameraError(denied, {
      userAgent: ANDROID_CHROME,
      standalone: false,
    });
    expect(message).toMatch(/denied/i);
    expect(steps.join('\n')).toMatch(/address bar/i);
  });

  it('gives a stepless message for a missing camera', () => {
    const { message, steps } = describeCameraError(
      new DOMException('none', 'NotFoundError'),
      { userAgent: ANDROID_CHROME, standalone: false },
    );
    expect(message).toMatch(/unable to access camera/i);
    expect(steps).toEqual([]);
  });
});
