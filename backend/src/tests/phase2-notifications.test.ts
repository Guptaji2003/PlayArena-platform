import test from 'node:test';
import assert from 'node:assert/strict';
import { WhatsAppNotificationService } from '../services/notification.service';

test('WhatsApp share links encode Unicode and URL content safely', () => {
  const url = WhatsAppNotificationService.createShareUrl('Match: Café vs Team & Score');
  assert.ok(url.startsWith('https://wa.me/?text='));
  assert.ok(url.includes('Caf%C3%A9'));
  assert.ok(url.includes('%26'));
});
