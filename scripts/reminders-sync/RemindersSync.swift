// Family Dashboard <-> Apple Reminders. Run by launchd every 5 minutes (see install.sh).
// 1. Applies actions queued from the site (done, delete, move to another day, new reminder).
// 2. Copies open reminders to public.reminders. Only each reminder's Apple ID, title, list name and
//    due date/time are sent. Notes, URLs, people, locations, priority, flags and the rest stay on the Mac.
//
// Usage: reminders-sync <supabase-url> <publishable-key> [--dry-run]
// The sync token is read from stdin (run.sh takes it from the Keychain), never from arguments.
// --dry-run reads Reminders and prints counts only: no actions applied, nothing sent.
import EventKit
import Foundation

let args = CommandLine.arguments
guard args.count >= 3 else { fputs("usage: reminders-sync <supabase-url> <publishable-key> [--dry-run]\n", stderr); exit(2) }
let supabaseURL = args[1], publishableKey = args[2]
let dryRun = args.contains("--dry-run")
let token = (String(data: FileHandle.standardInput.readDataToEndOfFile(), encoding: .utf8) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
if token.isEmpty && !dryRun { fputs("no sync token on stdin\n", stderr); exit(2) }

func log(_ s: String) { print("\(ISO8601DateFormatter().string(from: Date())) \(s)"); fflush(stdout) }

let cal = Calendar.current
let df = DateFormatter(); df.calendar = cal; df.locale = Locale(identifier: "en_US_POSIX"); df.dateFormat = "yyyy-MM-dd"

struct RPCError: Error, CustomStringConvertible { let description: String }
func rpc(_ name: String, _ body: [String: Any]) async throws -> Data {
  var req = URLRequest(url: URL(string: "\(supabaseURL)/rest/v1/rpc/\(name)")!)
  req.httpMethod = "POST"
  req.setValue("application/json", forHTTPHeaderField: "Content-Type")
  req.setValue(publishableKey, forHTTPHeaderField: "apikey")
  req.httpBody = try JSONSerialization.data(withJSONObject: body)
  let (data, resp) = try await URLSession.shared.data(for: req)
  let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
  guard (200..<300).contains(code) else { throw RPCError(description: "\(name): HTTP \(code) \(String(data: data, encoding: .utf8)?.prefix(300) ?? "")") }
  return data
}

let store = EKEventStore()
let granted: Bool
do { granted = try await store.requestFullAccessToReminders() } catch { log("Reminders access error: \(error)"); exit(1) }
guard granted else { log("No access to Reminders. Allow it in System Settings > Privacy & Security > Reminders."); exit(1) }

// ---------- 1. Apply queued actions ----------
// Sets the due date (all day when no time) and, for a timed reminder, one alert at that time.
func setDue(_ r: EKReminder, date: String, time: String?) -> Bool {
  guard let day = df.date(from: date) else { return false }
  var c = cal.dateComponents([.year, .month, .day], from: day)
  c.calendar = cal; c.timeZone = cal.timeZone
  if let t = time, !t.isEmpty {
    let hm = t.split(separator: ":").compactMap { Int($0) }
    guard hm.count >= 2 else { return false }
    c.hour = hm[0]; c.minute = hm[1]
  }
  r.dueDateComponents = c
  for a in r.alarms ?? [] { r.removeAlarm(a) }
  if c.hour != nil, let when = cal.date(from: c) { r.addAlarm(EKAlarm(absoluteDate: when)) }
  return true
}

if !dryRun {
  do {
    let data = try await rpc("take_reminder_actions", ["p_token": token])
    let actions = (try JSONSerialization.jsonObject(with: data) as? [[String: Any]]) ?? []
    for a in actions {
      guard let id = a["id"] as? Int, let kind = a["kind"] as? String else { continue }
      var status = "applied", errorText: String? = nil
      do {
        switch kind {
        case "complete", "delete", "reschedule":
          guard let rid = a["reminder_id"] as? String, let r = store.calendarItem(withIdentifier: rid) as? EKReminder else {
            status = "not_found"; errorText = "That reminder is no longer in Apple Reminders."; break
          }
          if kind == "complete" { r.isCompleted = true; try store.save(r, commit: true) }
          else if kind == "delete" { try store.remove(r, commit: true) }
          else {
            guard setDue(r, date: a["due_date"] as? String ?? "", time: a["due_time"] as? String) else { throw RPCError(description: "bad date") }
            try store.save(r, commit: true)
          }
        case "create":
          let r = EKReminder(eventStore: store)
          r.title = a["title"] as? String ?? "Reminder"
          guard let list = store.defaultCalendarForNewReminders() else { throw RPCError(description: "no default Reminders list") }
          r.calendar = list
          guard setDue(r, date: a["due_date"] as? String ?? "", time: a["due_time"] as? String) else { throw RPCError(description: "bad date") }
          try store.save(r, commit: true)
        default:
          status = "failed"; errorText = "unknown action \(kind)"
        }
      } catch {
        status = "failed"; errorText = "\(error)"
      }
      _ = try? await rpc("finish_reminder_action", ["p_token": token, "p_id": id, "p_status": status, "p_error": errorText ?? NSNull()])
      log("action \(id) \(kind): \(status)")
    }
  } catch {
    log("could not load actions: \(error)")
  }
}

// ---------- 2. Copy open reminders ----------
let today = cal.startOfDay(for: Date())
// Overdue: up to a year back. Upcoming: through the end of next week (Monday-based weeks).
let from = cal.date(byAdding: .day, value: -365, to: today)!
let weekday = cal.component(.weekday, from: today)          // 1 = Sunday
let monday = cal.date(byAdding: .day, value: -((weekday + 5) % 7), to: today)!
let end = cal.date(byAdding: .day, value: 14, to: monday)!  // exclusive: Monday after next
let lastDay = cal.date(byAdding: .day, value: -1, to: end)!

store.refreshSourcesIfNecessary()
let predicate = store.predicateForIncompleteReminders(withDueDateStarting: from, ending: end, calendars: nil)
let rows: [[String: Any]] = await withCheckedContinuation { cont in
  store.fetchReminders(matching: predicate) { found in
    var out: [[String: Any]] = []
    for r in found ?? [] {
      guard let c = r.dueDateComponents, let due = cal.date(from: c) else { continue }
      let title = (r.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      guard !title.isEmpty else { continue }
      var row: [String: Any] = [
        "id": r.calendarItemIdentifier,
        "title": String(title.prefix(500)),
        "list": String((r.calendar?.title ?? "Reminders").prefix(200)),
        "due_date": df.string(from: due),
      ]
      if let h = c.hour { row["due_time"] = String(format: "%02d:%02d", h, c.minute ?? 0) } else { row["due_time"] = NSNull() }
      out.append(row)
    }
    cont.resume(returning: out)
  }
}

if dryRun {
  let lists = Set(rows.compactMap { $0["list"] as? String }).count
  log("dry run: \(rows.count) reminders from \(lists) lists, \(df.string(from: from)) to \(df.string(from: lastDay)). Nothing sent.")
  exit(0)
}

do {
  let data = try await rpc("sync_reminders", ["p_token": token, "p_rows": rows, "p_from": df.string(from: from), "p_to": df.string(from: lastDay)])
  log("synced \(String(data: data, encoding: .utf8) ?? "?") reminders")
} catch { log("sync failed: \(error)"); exit(1) }
