import WidgetKit
import SwiftUI

private let appGroup = "group.app.flarmalodebop.ios"

struct MeetupPayload: Codable {
  var spot: String
  var when: String
  var ride: String
  var confirmed: Bool
}

struct PresencePayload: Codable {
  var text: String
  var online: Bool
}

struct MeetupEntry: TimelineEntry {
  let date: Date
  let meetup: MeetupPayload?
  let presence: PresencePayload?
}

struct MeetupProvider: TimelineProvider {
  func placeholder(in context: Context) -> MeetupEntry {
    MeetupEntry(
      date: Date(),
      meetup: MeetupPayload(spot: "Golden Corral", when: "Today · 2:00–3:30 PM", ride: "Frog drives", confirmed: true),
      presence: PresencePayload(text: "Online", online: true)
    )
  }

  func getSnapshot(in context: Context, completion: @escaping (MeetupEntry) -> Void) {
    completion(load())
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<MeetupEntry>) -> Void) {
    let entry = load()
    let next = Calendar.current.date(byAdding: .minute, value: 15, to: Date()) ?? Date().addingTimeInterval(900)
    completion(Timeline(entries: [entry], policy: .after(next)))
  }

  func load() -> MeetupEntry {
    let defaults = UserDefaults(suiteName: appGroup)
    var meetup: MeetupPayload? = nil
    if let raw = defaults?.string(forKey: "todayMeetup"),
       let data = raw.data(using: .utf8),
       let decoded = try? JSONDecoder().decode(MeetupPayload.self, from: data),
       decoded.confirmed {
      meetup = decoded
    }
    var presence: PresencePayload? = nil
    if let raw = defaults?.string(forKey: "partnerPresence"),
       let data = raw.data(using: .utf8),
       let decoded = try? JSONDecoder().decode(PresencePayload.self, from: data),
       !decoded.text.isEmpty {
      presence = decoded
    }
    return MeetupEntry(date: Date(), meetup: meetup, presence: presence)
  }
}

struct PresenceLine: View {
  var presence: PresencePayload

  var body: some View {
    HStack(spacing: 6) {
      Circle()
        .fill(presence.online ? Color(red: 0.24, green: 0.81, blue: 0.56) : Color(red: 0.54, green: 0.48, blue: 0.60))
        .frame(width: 7, height: 7)
      Text(presence.text)
        .font(.caption)
        .opacity(0.9)
    }
  }
}

struct MeetupWidgetView: View {
  @Environment(\.widgetFamily) var family
  var entry: MeetupProvider.Entry

  var body: some View {
    switch family {
    case .accessoryInline:
      Text(inlineText)
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: 2) {
          Circle()
            .fill(entry.presence?.online == true ? Color.green : Color.gray)
            .frame(width: 10, height: 10)
          Text(shortPresence)
            .font(.caption2)
            .minimumScaleFactor(0.6)
            .lineLimit(1)
        }
      }
    default:
      VStack(alignment: .leading, spacing: 6) {
        Text("Flarmo meetup")
          .font(.caption.weight(.bold))
          .foregroundStyle(Color(red: 1, green: 0.784, blue: 0.380))
        if let meetup = entry.meetup {
          Text(meetup.spot)
            .font(.headline)
          Text(meetup.when)
            .font(.subheadline)
          if !meetup.ride.isEmpty {
            Text(meetup.ride)
              .font(.caption)
              .opacity(0.75)
          }
        } else {
          Text("Nothing locked in yet")
            .font(.headline)
          Text("Propose one in Flarmo")
            .font(.caption)
            .opacity(0.75)
        }
        if let presence = entry.presence {
          PresenceLine(presence: presence)
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      .padding()
      .containerBackground(for: .widget) {
        Color(red: 0.165, green: 0.071, blue: 0.251)
      }
    }
  }

  var inlineText: String {
    if let presence = entry.presence {
      return presence.text
    }
    if let meetup = entry.meetup {
      return meetup.spot
    }
    return "Flarmo"
  }

  var shortPresence: String {
    if let presence = entry.presence {
      return presence.online ? "On" : "Away"
    }
    return "Flarmo"
  }
}

struct TodaysMeetup: Widget {
  let kind = "TodaysMeetup"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: MeetupProvider()) { entry in
      MeetupWidgetView(entry: entry)
    }
    .configurationDisplayName("Today's Restaurant Meetup")
    .description("Your locked-in meetup, and whether your partner is online.")
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryInline])
  }
}

@main
struct MeetupWidgetBundle: WidgetBundle {
  var body: some Widget {
    TodaysMeetup()
  }
}
