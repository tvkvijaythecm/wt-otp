import { createConsoleSender } from './console.js';
import { createBaileysSender } from './baileys.js';
import { createCloudSender } from './cloud.js';

export function createSender(config) {
  switch (config.sender) {
    case 'baileys':
      return createBaileysSender({ appName: config.appName, authDir: config.baileys.authDir });
    case 'cloud':
      return createCloudSender(config.cloud);
    case 'console':
      return createConsoleSender({ appName: config.appName });
    default:
      throw new Error(`Unknown SENDER "${config.sender}"`);
  }
}
