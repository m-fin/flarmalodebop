const { withAppDelegate, withEntitlementsPlist, withInfoPlist } = require('expo/config-plugins');

const MARKER = 'FLARMO_VOIP_PUSH';

function injectSwift(contents) {
  if (contents.includes(MARKER)) return contents;
  const boot = `
    // ${MARKER}
    FlarmoVoipPush.shared.start()
`;
  let next = contents;
  if (next.includes('return super.application(application, didFinishLaunchingWithOptions: launchOptions)')) {
    next = next.replace(
      'return super.application(application, didFinishLaunchingWithOptions: launchOptions)',
      `${boot}\n    return super.application(application, didFinishLaunchingWithOptions: launchOptions)`,
    );
  } else {
    throw new Error('withVoipPush: could not find where to start PushKit in AppDelegate.swift');;
  }
  next = `import PushKit\nimport CallKit\nimport AVFoundation\n` + next
  next += `

// ${MARKER}

final class FlarmoVoipPush: NSObject, PKPushRegistryDelegate {
  static let shared = FlarmoVoipPush()
  private var registry: PKPushRegistry?

  func start() {
    RNCallKeep.setup([
      "appName": "Flarmo",
      "handleType": "generic",
      "supportsVideo": true,
      "maximumCallGroups": 1,
      "maximumCallsPerCallGroup": 1,
      "includesCallsInRecents": false,
      "audioSession": ["categoryOptions": 0x4 | 0x20, "mode": AVAudioSession.Mode.voiceChat.rawValue],
    ])
    let registry = PKPushRegistry(queue: DispatchQueue.main)
    registry.delegate = self
    registry.desiredPushTypes = [.voIP]
    self.registry = registry
  }

  func pushRegistry(_ registry: PKPushRegistry, didUpdate pushCredentials: PKPushCredentials, for type: PKPushType) {
    RNVoipPushNotificationManager.didUpdate(pushCredentials, forType: type.rawValue)
  }

  func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {}

  func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload, for type: PKPushType, completion: @escaping () -> Void) {
    let data = payload.dictionaryPayload
    let raw = (data["uuid"] as? String) ?? (data["callId"] as? String) ?? ""
    // iOS kills the app if a VoIP push is not reported to CallKit.
    let uuidRaw = (UUID(uuidString: raw) ?? UUID()).uuidString
    let caller = (data["callerName"] as? String) ?? "Flarmo"
    let video = ((data["kind"] as? String) ?? "") == "video"
    RNVoipPushNotificationManager.didReceiveIncomingPush(with: payload, forType: type.rawValue)
    RNCallKeep.reportNewIncomingCall(
      uuidRaw.lowercased(),
      handle: caller,
      handleType: "generic",
      hasVideo: video,
      localizedCallerName: caller,
      supportsHolding: false,
      supportsDTMF: false,
      supportsGrouping: false,
      supportsUngrouping: false,
      fromPushKit: true,
      payload: data,
      withCompletionHandler: completion
    )
    // Stop ringing even if JavaScript never starts.
    let id = uuidRaw.lowercased()
    DispatchQueue.main.asyncAfter(deadline: .now() + 50) {
      let call = CXCallObserver().calls.first { $0.uuid.uuidString.lowercased() == id }
      if let call, !call.hasConnected, !call.hasEnded { RNCallKeep.endCall(withUUID: id, reason: 3) }
    }
  }
}
`;
  return next;
}

function injectObjc(contents) {
  if (contents.includes(MARKER)) return contents;
  return contents;
}

module.exports = function withVoipPush(config) {
  config = withInfoPlist(config, (config) => {
    const modes = new Set(config.modResults.UIBackgroundModes ?? []);
    modes.add('audio');
    modes.add('voip');
    config.modResults.UIBackgroundModes = [...modes];
    return config;
  });
  config = withEntitlementsPlist(config, (config) => {
    config.modResults['aps-environment'] = config.modResults['aps-environment'] ?? 'production';
    return config;
  });
  config = withAppDelegate(config, (config) => {
    if (config.modResults.language === 'swift') {
      config.modResults.contents = injectSwift(config.modResults.contents);
    } else {
      config.modResults.contents = injectObjc(config.modResults.contents);
    }
    return config;
  });
  return config;
};
