import Foundation
import Vision
import PDFKit

/// Output of `--layout`. It only measures; order, paragraphs and whether a page
/// is blank are decided by the app.
struct PageLayout: Encodable {
    let layout = 1
    let pageNumber: Int
    /// Pixels of the rendered page.
    let width: Int
    let height: Int
    /// Share of dark pixels.
    let ink: Double
    let lines: [LayoutLine]
}

struct LayoutLine: Encodable {
    let text: String
    let confidence: Double
    /// Top left, top right, bottom right, bottom left as x,y in 0-1, origin bottom left.
    let quad: [Double]
    /// Left and right edge of each word; empty when one of them is unknown.
    let words: [[Double]]
}

final class PageLayoutProcessor {
    private let renderScale: CGFloat = 300.0 / 72.0
    /// Some scan programs write one pixel as one point; at 300 dpi such a page
    /// would need several hundred megabytes.
    private let maxSide: CGFloat = 5000

    func processPage(pdfPath: String, pageNumber: Int) throws -> PageLayout {
        let url = URL(fileURLWithPath: pdfPath)
        guard let document = PDFDocument(url: url) else {
            throw OCRError.cannotOpenPDF(pdfPath)
        }

        let pageIndex = pageNumber - 1
        guard pageIndex >= 0, pageIndex < document.pageCount else {
            throw OCRError.invalidPageNumber(pageNumber, total: document.pageCount)
        }

        guard let page = document.page(at: pageIndex) else {
            throw OCRError.cannotLoadPage(pageNumber)
        }

        let image = try render(page: page)

        return PageLayout(
            pageNumber: pageNumber,
            width: image.width,
            height: image.height,
            ink: rounded(try inkShare(of: image)),
            lines: try recognizeLines(in: image)
        )
    }

    private func render(page: PDFPage) throws -> CGImage {
        let box = page.bounds(for: .cropBox)
        let turned = page.rotation % 180 != 0
        let pageWidth = turned ? box.height : box.width
        let pageHeight = turned ? box.width : box.height
        guard pageWidth > 0, pageHeight > 0 else {
            throw OCRError.renderFailed
        }

        let scale = min(renderScale, maxSide / max(pageWidth, pageHeight))
        let width = max(1, Int(pageWidth * scale))
        let height = max(1, Int(pageHeight * scale))

        guard let context = CGContext(
            data: nil,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue
        ) else {
            throw OCRError.renderFailed
        }

        context.setFillColor(CGColor.white)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))

        context.scaleBy(x: scale, y: scale)
        page.draw(with: .cropBox, to: context)

        guard let image = context.makeImage() else {
            throw OCRError.renderFailed
        }

        return image
    }

    /// Share of pixels clearly darker than the paper, on a small grey copy of the
    /// page without its outer 5 percent (scan borders).
    private func inkShare(of image: CGImage) throws -> Double {
        let width = 400
        let height = max(1, width * image.height / image.width)

        guard let context = CGContext(
            data: nil,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceGray(),
            bitmapInfo: CGImageAlphaInfo.none.rawValue
        ) else {
            throw OCRError.renderFailed
        }

        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))

        guard let data = context.data else {
            throw OCRError.renderFailed
        }

        let bytesPerRow = context.bytesPerRow
        let pixels = data.bindMemory(to: UInt8.self, capacity: bytesPerRow * height)
        let cutX = width / 20
        let cutY = height / 20

        var histogram = [Int](repeating: 0, count: 256)
        var total = 0
        for y in cutY..<(height - cutY) {
            for x in cutX..<(width - cutX) {
                histogram[Int(pixels[y * bytesPerRow + x])] += 1
                total += 1
            }
        }
        guard total > 0 else { return 0 }

        // The paper is the 90 percent quantile of the brightness.
        var paper = 0
        var seen = 0
        for value in 0..<256 {
            seen += histogram[value]
            if Double(seen) >= 0.9 * Double(total) {
                paper = value
                break
            }
        }

        let threshold = Double(paper) - 0.15 * 255
        var dark = 0
        for value in 0..<256 where Double(value) < threshold {
            dark += histogram[value]
        }

        return Double(dark) / Double(total)
    }

    private func recognizeLines(in image: CGImage) throws -> [LayoutLine] {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        request.recognitionLanguages = ["de-DE", "en-US"]
        request.automaticallyDetectsLanguage = true

        let handler = VNImageRequestHandler(cgImage: image, options: [:])
        try handler.perform([request])

        let observations = request.results ?? []
        return observations.compactMap { observation -> LayoutLine? in
            guard let candidate = observation.topCandidates(1).first else { return nil }
            let corners = [
                observation.topLeft,
                observation.topRight,
                observation.bottomRight,
                observation.bottomLeft
            ]
            return LayoutLine(
                text: candidate.string,
                confidence: rounded(Double(candidate.confidence)),
                quad: corners.flatMap { [rounded(Double($0.x)), rounded(Double($0.y))] },
                words: wordExtents(of: candidate)
            )
        }
    }

    private func wordExtents(of candidate: VNRecognizedText) -> [[Double]] {
        let text = candidate.string
        var extents: [[Double]] = []
        for word in text.split(separator: " ") {
            guard let box = try? candidate.boundingBox(for: word.startIndex..<word.endIndex) else {
                return []
            }
            extents.append([
                rounded(Double(box.boundingBox.minX)),
                rounded(Double(box.boundingBox.maxX))
            ])
        }
        return extents
    }

    private func rounded(_ value: Double) -> Double {
        (value * 10_000).rounded() / 10_000
    }
}
