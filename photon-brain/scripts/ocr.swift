// Usage: swift ocr.swift <image-path>
// Uses Apple Vision framework (VNRecognizeTextRequest) — no dependencies.
import Cocoa
import Vision

let args = CommandLine.arguments
guard args.count > 1 else {
    fputs("Usage: ocr.swift <image-path>\n", stderr)
    exit(1)
}

let imagePath = args[1]
guard let image = NSImage(contentsOfFile: imagePath),
      let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    fputs("Failed to load image at: \(imagePath)\n", stderr)
    exit(1)
}

var lines: [String] = []
let semaphore = DispatchSemaphore(value: 0)

let request = VNRecognizeTextRequest { req, _ in
    let observations = req.results as? [VNRecognizedTextObservation] ?? []
    lines = observations.compactMap { $0.topCandidates(1).first?.string }
    semaphore.signal()
}
request.recognitionLevel = .accurate
request.usesLanguageCorrection = true

let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
do {
    try handler.perform([request])
} catch {
    fputs("Vision error: \(error)\n", stderr)
    exit(1)
}

semaphore.wait()
print(lines.joined(separator: "\n"))
