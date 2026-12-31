const { withXcodeProject, IOSConfig } = require('expo/config-plugins');

// iOS half of @config-plugins/react-native-callkeep, without its Android phone permissions.
module.exports = function withCallKit(config) {
  return withXcodeProject(config, (config) => {
    const project = config.modResults;
    const target = IOSConfig.XcodeUtils.getApplicationNativeTarget({ project, projectName: config.modRequest.projectName });
    project.addFramework('CallKit.framework', { target: target.uuid });
    project.addFramework('Intents.framework', { target: target.uuid, weak: true });
    return config;
  });
};
