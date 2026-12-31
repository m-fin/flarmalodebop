const { withDangerousMod, withXcodeProject } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const HEADER = `#import <RNVoipPushNotification/RNVoipPushNotificationManager.h>
#import <RNCallKeep/RNCallKeep.h>
`;

module.exports = function withVoipBridgingHeader(config) {
  config = withDangerousMod(config, [
    'ios',
    async (config) => {
      const projectRoot = config.modRequest.platformProjectRoot;
      const name = config.modRequest.projectName ?? 'Flarmalodebop';
      const headerPath = path.join(projectRoot, name, `${name}-Bridging-Header.h`);
      fs.mkdirSync(path.dirname(headerPath), { recursive: true });
      const existing = fs.existsSync(headerPath) ? fs.readFileSync(headerPath, 'utf8') : '';
      if (!existing.includes('RNVoipPushNotificationManager.h')) {
        fs.writeFileSync(headerPath, `${existing}\n${HEADER}`);
      }
      return config;
    },
  ]);
  config = withXcodeProject(config, (config) => {
    const project = config.modResults;
    const name = config.modRequest.projectName ?? 'Flarmalodebop';
    const header = `${name}/${name}-Bridging-Header.h`;
    const configurations = project.pbxXCBuildConfigurationSection();
    for (const key of Object.keys(configurations)) {
      const item = configurations[key];
      if (typeof item !== 'object' || !item.buildSettings) continue;
      // Only the app target: the widget extension has no CallKit pods.
      if (String(item.buildSettings.PRODUCT_NAME ?? '').replace(/"/g, '') === name) {
        item.buildSettings.SWIFT_OBJC_BRIDGING_HEADER = `"${header}"`;
      }
    }
    return config;
  });
  return config;
};
