import Foundation
import ApplicationServices
import CoreGraphics
import Darwin

private let stdoutQueue = DispatchQueue(label: "drt.hook.stdout", qos: .utility)

private func nowEpochMs() -> Int64 {
    return Int64(Date().timeIntervalSince1970 * 1000.0)
}

private func writeLineSync(_ line: String) {
    let payload = line + "\n"
    payload.withCString { ptr in
        _ = fputs(ptr, stdout)
        _ = fflush(stdout)
    }
}

private func emitLine(_ line: String) {
    stdoutQueue.async {
        writeLineSync(line)
    }
}

// Security redline: verify Accessibility permission before creating any event tap.
// Never run modifier double-tap detection solely on flagsChanged without keyDown visibility.
guard AXIsProcessTrusted() else {
    writeLineSync("{\"ev\":\"permission_denied\",\"platform\":\"darwin\",\"ts\":\(nowEpochMs())}")
    exit(2)
}

private let kDeviceLeftCtrlMask: UInt64 = 0x00000001
private let kDeviceRightCtrlMask: UInt64 = 0x00002000
private let kDeviceLeftShiftMask: UInt64 = 0x00000002
private let kDeviceRightShiftMask: UInt64 = 0x00000004
private let kDeviceLeftCmdMask: UInt64 = 0x00000008
private let kDeviceRightCmdMask: UInt64 = 0x00000010
private let kDeviceLeftAltMask: UInt64 = 0x00000020
private let kDeviceRightAltMask: UInt64 = 0x00000040

private func mapKeyCode(_ keyCode: Int64) -> String {
    switch keyCode {
    case 59: return "ControlLeft"
    case 62: return "ControlRight"
    case 58: return "AltLeft"
    case 61: return "AltRight"
    case 56: return "ShiftLeft"
    case 60: return "ShiftRight"
    case 55: return "MetaLeft"
    case 54: return "MetaRight"
    case 48: return "Tab"
    case 53: return "Escape"
    case 49: return "Space"
    case 36: return "Enter"
    case 51: return "Backspace"
    default: return "Key_\(keyCode)"
    }
}

private func isModifierPressed(keyCode: Int64, flags: CGEventFlags) -> Bool? {
    let raw = flags.rawValue
    switch keyCode {
    case 59: // ControlLeft
        if !flags.contains(.maskControl) { return false }
        let anyDevice = (raw & (kDeviceLeftCtrlMask | kDeviceRightCtrlMask)) != 0
        return anyDevice ? (raw & kDeviceLeftCtrlMask) != 0 : true
    case 62: // ControlRight
        if !flags.contains(.maskControl) { return false }
        let anyDevice = (raw & (kDeviceLeftCtrlMask | kDeviceRightCtrlMask)) != 0
        return anyDevice ? (raw & kDeviceRightCtrlMask) != 0 : true
    case 58: // AltLeft (Option)
        if !flags.contains(.maskAlternate) { return false }
        let anyDevice = (raw & (kDeviceLeftAltMask | kDeviceRightAltMask)) != 0
        return anyDevice ? (raw & kDeviceLeftAltMask) != 0 : true
    case 61: // AltRight (Option)
        if !flags.contains(.maskAlternate) { return false }
        let anyDevice = (raw & (kDeviceLeftAltMask | kDeviceRightAltMask)) != 0
        return anyDevice ? (raw & kDeviceRightAltMask) != 0 : true
    case 56: // ShiftLeft
        if !flags.contains(.maskShift) { return false }
        let anyDevice = (raw & (kDeviceLeftShiftMask | kDeviceRightShiftMask)) != 0
        return anyDevice ? (raw & kDeviceLeftShiftMask) != 0 : true
    case 60: // ShiftRight
        if !flags.contains(.maskShift) { return false }
        let anyDevice = (raw & (kDeviceLeftShiftMask | kDeviceRightShiftMask)) != 0
        return anyDevice ? (raw & kDeviceRightShiftMask) != 0 : true
    case 55: // MetaLeft (Command)
        if !flags.contains(.maskCommand) { return false }
        let anyDevice = (raw & (kDeviceLeftCmdMask | kDeviceRightCmdMask)) != 0
        return anyDevice ? (raw & kDeviceLeftCmdMask) != 0 : true
    case 54: // MetaRight (Command)
        if !flags.contains(.maskCommand) { return false }
        let anyDevice = (raw & (kDeviceLeftCmdMask | kDeviceRightCmdMask)) != 0
        return anyDevice ? (raw & kDeviceRightCmdMask) != 0 : true
    default:
        return nil
    }
}

private var globalEventTap: CFMachPort?

private let eventTapCallback: CGEventTapCallBack = { _, type, event, _ in
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
        if let tap = globalEventTap {
            CGEvent.tapEnable(tap: tap, enable: true)
        }
        return Unmanaged.passUnretained(event)
    }

    let ts = nowEpochMs()

    switch type {
    case .leftMouseDown, .rightMouseDown, .otherMouseDown, .scrollWheel:
        emitLine("{\"ev\":\"ptr\",\"ts\":\(ts)}")

    case .keyDown:
        let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
        let isRepeat = event.getIntegerValueField(.keyboardEventAutorepeat) != 0
        let code = mapKeyCode(keyCode)
        if isRepeat {
            emitLine("{\"ev\":\"kd\",\"code\":\"\(code)\",\"repeat\":true,\"ts\":\(ts)}")
        } else {
            emitLine("{\"ev\":\"kd\",\"code\":\"\(code)\",\"ts\":\(ts)}")
        }

    case .keyUp:
        let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
        let code = mapKeyCode(keyCode)
        emitLine("{\"ev\":\"ku\",\"code\":\"\(code)\",\"ts\":\(ts)}")

    case .flagsChanged:
        let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
        // CapsLock (57) reports a latched toggle state rather than physical hold, and Fn (63)
        // can be non-pairing; emit transient interrupt ("ptr") so FSM never sticks in POISONED.
        if keyCode == 57 || keyCode == 63 {
            emitLine("{\"ev\":\"ptr\",\"ts\":\(ts)}")
        } else if let pressed = isModifierPressed(keyCode: keyCode, flags: event.flags) {
            let code = mapKeyCode(keyCode)
            let ev = pressed ? "kd" : "ku"
            emitLine("{\"ev\":\"\(ev)\",\"code\":\"\(code)\",\"ts\":\(ts)}")
        }

    default:
        break
    }

    return Unmanaged.passUnretained(event)
}

// Strictly subscribe only to keyboard and discrete pointer/scroll events (never pointer motion).
private let eventMask: CGEventMask =
    (1 << CGEventType.keyDown.rawValue)
    | (1 << CGEventType.keyUp.rawValue)
    | (1 << CGEventType.flagsChanged.rawValue)
    | (1 << CGEventType.leftMouseDown.rawValue)
    | (1 << CGEventType.rightMouseDown.rawValue)
    | (1 << CGEventType.otherMouseDown.rawValue)
    | (1 << CGEventType.scrollWheel.rawValue)

guard let eventTap = CGEvent.tapCreate(
    tap: .cgSessionEventTap,
    place: .headInsertEventTap,
    options: .listenOnly,
    eventsOfInterest: eventMask,
    callback: eventTapCallback,
    userInfo: nil
) else {
    writeLineSync("{\"ev\":\"permission_denied\",\"platform\":\"darwin\",\"ts\":\(nowEpochMs())}")
    exit(2)
}

globalEventTap = eventTap

private let runLoopSource = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, eventTap, 0)
private let mainRunLoop = CFRunLoopGetMain()
CFRunLoopAddSource(mainRunLoop, runLoopSource, .commonModes)
CGEvent.tapEnable(tap: eventTap, enable: true)

// Monitor parent stdin EOF so helper exits cleanly if Electron terminates.
private let stdinSource = DispatchSource.makeReadSource(fileDescriptor: STDIN_FILENO, queue: DispatchQueue.global(qos: .background))
stdinSource.setEventHandler {
    var buf = [UInt8](repeating: 0, count: 64)
    let bytesRead = read(STDIN_FILENO, &buf, buf.count)
    if bytesRead <= 0 {
        stdinSource.cancel()
        CFRunLoopStop(mainRunLoop)
    }
}
stdinSource.resume()

emitLine("{\"ev\":\"ready\",\"platform\":\"darwin\",\"ts\":\(nowEpochMs())}")

CFRunLoopRun()

CGEvent.tapEnable(tap: eventTap, enable: false)
stdoutQueue.sync {}
exit(0)
