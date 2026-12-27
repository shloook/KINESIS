import AVFoundation
import Foundation
import Speech

func emit(_ obj: [String: Any], exitCode: Int32 = 0) -> Never {
    if let data = try? JSONSerialization.data(withJSONObject: obj),
       let str = String(data: data, encoding: .utf8) {
        print(str)
        fflush(stdout)
    }
    exit(exitCode)
}

func validateAudioFile(at url: URL) -> String? {
    let fm = FileManager.default
    guard fm.fileExists(atPath: url.path) else {
        return "Audio file does not exist."
    }
    guard let attrs = try? fm.attributesOfItem(atPath: url.path),
          let fileSize = attrs[.size] as? NSNumber,
          fileSize.intValue > 44 else {
        return "Audio file is empty or missing WAV header."
    }
    guard let data = try? Data(contentsOf: url, options: .mappedIfSafe),
          data.count >= 12,
          String(data: data.subdata(in: 0..<4), encoding: .ascii) == "RIFF",
          String(data: data.subdata(in: 8..<12), encoding: .ascii) == "WAVE" else {
        return "Invalid WAV container (expected RIFF/WAVE header)."
    }

    do {
        let audioFile = try AVAudioFile(forReading: url)
        let format = audioFile.processingFormat
        if audioFile.length <= 0 {
            return "Audio file contains zero PCM frames."
        }
        if format.sampleRate < 8000 || format.sampleRate > 48000 {
            return "Unsupported audio sample rate (\(Int(format.sampleRate)) Hz; expected 8000–48000 Hz)."
        }
        if format.channelCount < 1 || format.channelCount > 2 {
            return "Unsupported channel count (\(format.channelCount); expected mono or stereo)."
        }
        return nil
    } catch {
        return "Unable to read audio file: \(error.localizedDescription)"
    }
}

let args = CommandLine.arguments
guard args.count >= 2 else {
    emit(["ok": false, "code": "INVALID_AUDIO", "error": "Missing audio file path."], exitCode: 1)
}

if args[1] == "--check" {
    let status = SFSpeechRecognizer.authorizationStatus()
    let name: String
    switch status {
    case .authorized: name = "authorized"
    case .denied: name = "denied"
    case .restricted: name = "restricted"
    default: name = "notDetermined"
    }
    emit(["ok": true, "status": name], exitCode: 0)
}

let noPrompt = args.contains("--no-prompt")
let positional = args.dropFirst().filter { !$0.hasPrefix("--") }
guard let wavPath = positional.first else {
    emit(["ok": false, "code": "INVALID_AUDIO", "error": "Missing WAV path argument."], exitCode: 1)
}
let audioURL = URL(fileURLWithPath: wavPath)
let localeId = positional.count >= 2 && !positional[positional.index(positional.startIndex, offsetBy: 1)].isEmpty
    ? positional[positional.index(positional.startIndex, offsetBy: 1)]
    : Locale.current.identifier

if let validationError = validateAudioFile(at: audioURL) {
    emit(["ok": false, "code": "INVALID_AUDIO", "error": validationError], exitCode: 0)
}

let timeoutItem = DispatchWorkItem {
    emit(["ok": false, "code": "TIMEOUT", "error": "Speech transcription timed out."], exitCode: 0)
}
DispatchQueue.main.asyncAfter(deadline: .now() + 6.5, execute: timeoutItem)

func startRecognition(preferOnDevice: Bool = true, triedLocaleFallback: Bool = false) {
    let targetLocale = triedLocaleFallback ? "en-US" : localeId
    let chosenLocale = Locale(identifier: targetLocale)
    guard let recognizer = SFSpeechRecognizer(locale: chosenLocale) ?? SFSpeechRecognizer() else {
        timeoutItem.cancel()
        emit(["ok": false, "code": "UNSUPPORTED", "error": "No speech recognizer available for locale \(targetLocale)."], exitCode: 0)
    }
    guard recognizer.isAvailable else {
        if !triedLocaleFallback && localeId != "en-US" {
            startRecognition(preferOnDevice: preferOnDevice, triedLocaleFallback: true)
            return
        }
        timeoutItem.cancel()
        emit(["ok": false, "code": "UNSUPPORTED", "error": "macOS speech recognizer is currently unavailable."], exitCode: 0)
    }

    let request = SFSpeechURLRecognitionRequest(url: audioURL)
    request.shouldReportPartialResults = false
    let usingOnDevice = preferOnDevice && recognizer.supportsOnDeviceRecognition
    if usingOnDevice {
        request.requiresOnDeviceRecognition = true
    }

    var completed = false
    recognizer.recognitionTask(with: request) { result, error in
        if completed { return }
        if let error = error {
            completed = true
            if usingOnDevice {
                startRecognition(preferOnDevice: false, triedLocaleFallback: triedLocaleFallback)
                return
            }
            if !triedLocaleFallback && localeId != "en-US" {
                startRecognition(preferOnDevice: false, triedLocaleFallback: true)
                return
            }
            timeoutItem.cancel()
            emit(["ok": false, "code": "EXIT", "error": error.localizedDescription], exitCode: 0)
        }
        if let result = result, result.isFinal {
            completed = true
            timeoutItem.cancel()
            let text = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty {
                emit(["ok": false, "code": "EXIT", "error": "No speech detected in audio clip."], exitCode: 0)
            }
            emit(["ok": true, "text": text], exitCode: 0)
        }
    }
}

let status = SFSpeechRecognizer.authorizationStatus()
if status == .authorized {
    startRecognition()
} else if status == .notDetermined && !noPrompt {
    SFSpeechRecognizer.requestAuthorization { newStatus in
        DispatchQueue.main.async {
            if newStatus == .authorized {
                startRecognition()
            } else {
                timeoutItem.cancel()
                emit([
                    "ok": false,
                    "code": "NOT_ALLOWED",
                    "error": "Speech recognition denied. Enable in System Settings → Privacy & Security → Speech Recognition."
                ], exitCode: 0)
            }
        }
    }
} else {
    timeoutItem.cancel()
    emit([
        "ok": false,
        "code": "NOT_ALLOWED",
        "error": status == .notDetermined
            ? "Speech recognition permission has not been granted yet. Open Kinesis.app from Finder and allow Speech Recognition."
            : "Speech recognition denied. Enable in System Settings → Privacy & Security → Speech Recognition."
    ], exitCode: 0)
}

RunLoop.main.run()
