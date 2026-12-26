import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { PDFDocument } from 'pdf-lib';
import type { OptimizationMode, PaperTarget } from './types.ts';
import { FILE_AUTHOR_METADATA } from './workspace.ts';

const execFileAsync = promisify(execFile);

// Standard print dimensions in PDF points (72 points = 1 inch)
export const PAPER_DIMENSIONS: Record<Exclude<PaperTarget, 'Original'>, { width: number; height: number }> = {
  A4: { width: 595.28, height: 841.89 },
  Legal: { width: 612, height: 1008 },
};

export type PdfColorMode = 'original' | 'clean_gray' | 'ink_only_bw';

export interface PdfAnalysisResult {
  isPdf: boolean;
  isImage: boolean;
  pageCount: number;
  originalSizeBytes: number;
  estimatedSizes: {
    print_safe_crisp: number;
    balanced_compact: number;
    high_compression: number;
  };
  canOptimize: boolean;
  engine?: 'ghostscript' | 'pdf-lib';
  colorMode?: PdfColorMode;
  warning?: string;
}

export interface PdfOptimizationResult {
  buffer: Buffer;
  originalSizeBytes: number;
  optimizedSizeBytes: number;
  paperTarget: PaperTarget;
  mode: OptimizationMode;
  fallbackUsed: boolean;
  engine?: 'ghostscript' | 'pdf-lib';
  note: string;
}

let cachedGsBinary: string | null | undefined = undefined;

/**
 * Auto-detects Ghostscript across Linux/macOS (`gs`) and Windows
 * (`gswin64c`, `gswin32c`, plus standard Program Files install paths).
 */
export function detectGhostscriptBinary(): string | null {
  if (cachedGsBinary !== undefined) return cachedGsBinary;

  const tryBin = (bin: string): boolean => {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore', timeout: 3000 });
      return true;
    } catch {
      return false;
    }
  };

  const candidates: string[] = [];
  if (process.platform === 'win32') {
    candidates.push('gswin64c', 'gswin32c', 'gswin64c.exe', 'gswin32c.exe');
    const progRoots = [
      process.env.ProgramFiles || 'C:\\Program Files',
      process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
    ];
    for (const root of progRoots) {
      const gsParent = path.join(root, 'gs');
      try {
        if (fs.existsSync(gsParent)) {
          const versions = fs
            .readdirSync(gsParent, { withFileTypes: true })
            .filter((d) => d.isDirectory())
            .map((d) => d.name)
            .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
          for (const ver of versions) {
            candidates.push(path.join(gsParent, ver, 'bin', 'gswin64c.exe'));
            candidates.push(path.join(gsParent, ver, 'bin', 'gswin32c.exe'));
          }
        }
      } catch {
        // Skip unreadable Program Files directories
      }
    }
  } else {
    candidates.push('gs', '/usr/bin/gs', '/usr/local/bin/gs', '/opt/homebrew/bin/gs');
  }

  for (const bin of candidates) {
    if (tryBin(bin)) {
      cachedGsBinary = bin;
      return bin;
    }
  }

  cachedGsBinary = null;
  return null;
}

interface GsPreset {
  pdfSettings: string;
  colorDpi: number;
  grayDpi: number;
  monoDpi: number;
  jpegQ: number;
  label: string;
}

const GS_PRESETS: Record<Exclude<OptimizationMode, 'none_fallback'>, GsPreset> = {
  print_safe_crisp: {
    pdfSettings: '/ebook',
    colorDpi: 150,
    grayDpi: 150,
    monoDpi: 300,
    jpegQ: 78,
    label: '150 DPI Print-Safe Crisp',
  },
  balanced_compact: {
    pdfSettings: '/ebook',
    colorDpi: 120,
    grayDpi: 120,
    monoDpi: 200,
    jpegQ: 60,
    label: '120 DPI Balanced Compact',
  },
  high_compression: {
    pdfSettings: '/screen',
    colorDpi: 96,
    grayDpi: 96,
    monoDpi: 150,
    jpegQ: 46,
    label: '96 DPI Ultra Compact (Web/Sub-150KB target)',
  },
};

/**
 * Runs real Ghostscript PDF optimization (image downsampling + JPEG recompression +
 * font subsetting + duplicate image deduplication) — identical technology to
 * online PDF optimizers, but 100% private & offline inside your PC/server.
 */
async function optimizeWithGhostscript(
  buffer: Buffer,
  paperTarget: PaperTarget,
  mode: Exclude<OptimizationMode, 'none_fallback'>,
  colorMode: PdfColorMode = 'original'
): Promise<Buffer | null> {
  const gsBin = detectGhostscriptBinary();
  if (!gsBin) return null;

  const preset = GS_PRESETS[mode];
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'office-pdfopt-'));
  const inPath = path.join(tmpDir, 'input.pdf');
  const outPath = path.join(tmpDir, 'output.pdf');

  try {
    await fs.promises.writeFile(inPath, buffer);

    const args: string[] = [
      '-sDEVICE=pdfwrite',
      '-dCompatibilityLevel=1.5',
      '-dNOPAUSE',
      '-dQUIET',
      '-dBATCH',
      '-dSAFER',
      '-dDetectDuplicateImages=true',
      '-dCompressFonts=true',
      '-dSubsetFonts=true',
      '-dOptimize=true',
      '-dFastWebView=true',
    ];

    if (colorMode === 'ink_only_bw') {
      // Pure 1-bit ink-only mode: removes ALL white/gray paper background data (0% C/M/Y, pure white)
      // Keeps high DPI (250/200/150) so Bangla conjuncts, legal digits & signatures stay razor sharp.
      const bwDpi = mode === 'print_safe_crisp' ? 250 : mode === 'balanced_compact' ? 200 : 150;
      args.push(
        '-sColorConversionStrategy=Gray',
        '-dProcessColorModel=/DeviceGray',
        '-dDownsampleMonoImages=true',
        '-dMonoImageDownsampleType=/Subsample',
        `-dMonoImageResolution=${bwDpi}`,
        '-dMonoImageDownsampleThreshold=1.1',
        '-dMonoImageFilter=/CCITTFaxEncode'
      );
    } else if (colorMode === 'clean_gray') {
      // Clean White Paper (Grayscale): strips gray/yellow scan shadows to pure white (0% background ink)
      // while preserving smooth shades for faint handwriting & seals.
      args.push(
        `-dPDFSETTINGS=${preset.pdfSettings}`,
        '-sColorConversionStrategy=Gray',
        '-dProcessColorModel=/DeviceGray',
        '-dDownsampleGrayImages=true',
        '-dGrayImageDownsampleType=/Bicubic',
        `-dGrayImageResolution=${preset.grayDpi}`,
        '-dGrayImageDownsampleThreshold=1.1',
        '-dAutoFilterGrayImages=false',
        '-dGrayImageFilter=/DCTEncode',
        `-dJPEGQ=${Math.max(45, preset.jpegQ - 10)}`
      );
    } else {
      args.push(
        `-dPDFSETTINGS=${preset.pdfSettings}`,
        '-dDownsampleColorImages=true',
        '-dColorImageDownsampleType=/Bicubic',
        `-dColorImageResolution=${preset.colorDpi}`,
        '-dColorImageDownsampleThreshold=1.1',
        '-dDownsampleGrayImages=true',
        '-dGrayImageDownsampleType=/Bicubic',
        `-dGrayImageResolution=${preset.grayDpi}`,
        '-dGrayImageDownsampleThreshold=1.1',
        '-dDownsampleMonoImages=true',
        '-dMonoImageDownsampleType=/Subsample',
        `-dMonoImageResolution=${preset.monoDpi}`,
        '-dMonoImageDownsampleThreshold=1.2',
        '-dAutoFilterColorImages=false',
        '-dColorImageFilter=/DCTEncode',
        '-dAutoFilterGrayImages=false',
        '-dGrayImageFilter=/DCTEncode',
        `-dJPEGQ=${preset.jpegQ}`
      );
    }

    if (paperTarget === 'A4' || paperTarget === 'Legal') {
      const dims = PAPER_DIMENSIONS[paperTarget];
      args.push(
        `-dDEVICEWIDTHPOINTS=${Math.round(dims.width)}`,
        `-dDEVICEHEIGHTPOINTS=${Math.round(dims.height)}`,
        '-dFIXEDMEDIA',
        '-dPDFFitPage'
      );
    }

    args.push(`-sOutputFile=${outPath}`);

    if (colorMode === 'ink_only_bw') {
      // Snap shadowed gray/off-white background (>72% bright) to pure white (1.0 -> zero ink data)
      args.push('-c', '{ 0.72 gt { 1.0 } { 0.0 } ifelse } settransfer', '-f', inPath);
    } else if (colorMode === 'clean_gray') {
      // Whiten light paper background (>78% bright -> 1.0) & deepen dark text (<15% -> 0.0)
      args.push(
        '-c',
        '{ dup 0.78 gt { pop 1.0 } { dup 0.15 lt { pop 0.0 } { 0.15 sub 0.63 div } ifelse } ifelse } settransfer',
        '-f',
        inPath
      );
    } else {
      args.push(inPath);
    }

    await execFileAsync(gsBin, args, {
      timeout: 35000,
      maxBuffer: 10 * 1024 * 1024,
    });

    if (!fs.existsSync(outPath)) return null;
    const outBuf = await fs.promises.readFile(outPath);
    if (!outBuf || outBuf.length < 256) return null;
    return outBuf;
  } catch (err) {
    console.warn('[PDF Optimizer] Ghostscript fallback:', err instanceof Error ? err.message : err);
    return null;
  } finally {
    try {
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
}

export async function analyzeUploadedFile(
  buffer: Buffer,
  mimeType: string,
  filename: string,
  colorMode: PdfColorMode = 'original'
): Promise<PdfAnalysisResult> {
  const originalSizeBytes = buffer.length;
  const lower = filename.toLowerCase();
  const isPdf = mimeType === 'application/pdf' || lower.endsWith('.pdf');
  const isImage =
    mimeType.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(lower);
  const hasGs = Boolean(detectGhostscriptBinary());

  if (isPdf) {
    try {
      const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: false });
      const pageCount = pdfDoc.getPageCount();

      if (hasGs && originalSizeBytes <= 25 * 1024 * 1024) {
        const [crispBuf, balBuf, highBuf] = await Promise.all([
          optimizeWithGhostscript(buffer, 'Original', 'print_safe_crisp', colorMode),
          optimizeWithGhostscript(buffer, 'Original', 'balanced_compact', colorMode),
          optimizeWithGhostscript(buffer, 'Original', 'high_compression', colorMode),
        ]);
        return {
          isPdf: true,
          isImage: false,
          pageCount,
          originalSizeBytes,
          estimatedSizes: {
            print_safe_crisp: Math.min(originalSizeBytes, crispBuf?.length || originalSizeBytes),
            balanced_compact: Math.min(originalSizeBytes, balBuf?.length || crispBuf?.length || originalSizeBytes),
            high_compression: Math.min(originalSizeBytes, highBuf?.length || balBuf?.length || originalSizeBytes),
          },
          canOptimize: true,
          engine: 'ghostscript',
          colorMode,
        };
      }

      // Fallback estimate using pdf-lib object-stream re-serialization
      const crispBytes = await reserializePdfBuffer(buffer, 'A4', 'print_safe_crisp');
      const crispSize = crispBytes.fallbackUsed ? originalSizeBytes : crispBytes.optimizedSizeBytes;

      return {
        isPdf: true,
        isImage: false,
        pageCount,
        originalSizeBytes,
        estimatedSizes: {
          print_safe_crisp: Math.min(originalSizeBytes, crispSize),
          balanced_compact: Math.max(Math.round(Math.min(originalSizeBytes, crispSize) * 0.86), 2048),
          high_compression: Math.max(Math.round(Math.min(originalSizeBytes, crispSize) * 0.72), 1800),
        },
        canOptimize: true,
        engine: 'pdf-lib',
        warning:
          'High-compression Ghostscript engine is not installed on this PC yet. Install free Ghostscript (gswin64c) once for crisp sub-150KB scan compression.',
      };
    } catch {
      return {
        isPdf: true,
        isImage: false,
        pageCount: 0,
        originalSizeBytes,
        estimatedSizes: {
          print_safe_crisp: originalSizeBytes,
          balanced_compact: originalSizeBytes,
          high_compression: originalSizeBytes,
        },
        canOptimize: false,
        engine: hasGs ? 'ghostscript' : 'pdf-lib',
        warning: 'Encrypted or protected PDF detected — original clean file will be preserved via safe fallback.',
      };
    }
  }

  if (isImage) {
    if (hasGs && originalSizeBytes <= 20 * 1024 * 1024) {
      try {
        const [crispRes, balRes, highRes] = await Promise.all([
          optimizeDocumentBuffer(buffer, mimeType, filename, 'A4', 'print_safe_crisp', true, colorMode),
          optimizeDocumentBuffer(buffer, mimeType, filename, 'A4', 'balanced_compact', true, colorMode),
          optimizeDocumentBuffer(buffer, mimeType, filename, 'A4', 'high_compression', true, colorMode),
        ]);
        return {
          isPdf: false,
          isImage: true,
          pageCount: 1,
          originalSizeBytes,
          estimatedSizes: {
            print_safe_crisp: crispRes.optimizedSizeBytes,
            balanced_compact: balRes.optimizedSizeBytes,
            high_compression: highRes.optimizedSizeBytes,
          },
          canOptimize: true,
          engine: 'ghostscript',
          colorMode,
        };
      } catch {
        // Fall through to estimate
      }
    }
    return {
      isPdf: false,
      isImage: true,
      pageCount: 1,
      originalSizeBytes,
      estimatedSizes: {
        print_safe_crisp: Math.round(originalSizeBytes * (hasGs ? 0.35 : 0.92)),
        balanced_compact: Math.round(originalSizeBytes * (hasGs ? 0.22 : 0.78)),
        high_compression: Math.round(originalSizeBytes * (hasGs ? 0.14 : 0.62)),
      },
      canOptimize: true,
      engine: hasGs ? 'ghostscript' : 'pdf-lib',
      colorMode,
    };
  }

  return {
    isPdf: false,
    isImage: false,
    pageCount: 0,
    originalSizeBytes,
    estimatedSizes: {
      print_safe_crisp: originalSizeBytes,
      balanced_compact: originalSizeBytes,
      high_compression: originalSizeBytes,
    },
    canOptimize: false,
    engine: hasGs ? 'ghostscript' : 'pdf-lib',
  };
}

async function reserializePdfBuffer(
  buffer: Buffer,
  paperTarget: PaperTarget,
  mode: Exclude<OptimizationMode, 'none_fallback'>,
  colorMode: PdfColorMode = 'original'
): Promise<PdfOptimizationResult> {
  const originalSizeBytes = buffer.length;

  // 1) Try real Ghostscript compression first (dramatic sub-150KB scan compression with sharp text)
  const gsBuf = await optimizeWithGhostscript(buffer, paperTarget, mode, colorMode);
  if (gsBuf && gsBuf.length > 0) {
    if (paperTarget === 'Original' && colorMode === 'original' && gsBuf.length >= originalSizeBytes) {
      return {
        buffer,
        originalSizeBytes,
        optimizedSizeBytes: originalSizeBytes,
        paperTarget,
        mode: 'none_fallback',
        fallbackUsed: true,
        engine: 'ghostscript',
        note: 'Original file is already smaller/optimal — preserved original clean file.',
      };
    }
    if (gsBuf.length > originalSizeBytes * 1.4 && paperTarget === 'Original' && colorMode === 'original') {
      return {
        buffer,
        originalSizeBytes,
        optimizedSizeBytes: originalSizeBytes,
        paperTarget,
        mode: 'none_fallback',
        fallbackUsed: true,
        engine: 'ghostscript',
        note: 'Original PDF is already super compact — preserved original.',
      };
    }
    const modeDesc =
      colorMode === 'ink_only_bw'
        ? 'Ink-Only B&W (White BG removed)'
        : colorMode === 'clean_gray'
          ? 'Clean White BG Grayscale'
          : GS_PRESETS[mode].label;
    return {
      buffer: gsBuf,
      originalSizeBytes,
      optimizedSizeBytes: gsBuf.length,
      paperTarget,
      mode,
      fallbackUsed: false,
      engine: 'ghostscript',
      note: `Optimized offline with Ghostscript (${modeDesc}, ${paperTarget})`,
    };
  }

  // 2) Safe fallback using pure JS pdf-lib (object streams + paper fitting)
  try {
    const srcDoc = await PDFDocument.load(buffer, { ignoreEncryption: false });
    const outDoc = await PDFDocument.create();

    outDoc.setProducer('Office Management PDF Print Engine');
    outDoc.setCreator('Office Management');
    outDoc.setAuthor(FILE_AUTHOR_METADATA);

    const pages = srcDoc.getPages();
    const marginPts = mode === 'print_safe_crisp' ? 24 : mode === 'balanced_compact' ? 18 : 14;

    for (let i = 0; i < pages.length; i++) {
      const srcPage = pages[i];
      const { width: srcW, height: srcH } = srcPage.getSize();

      if (paperTarget === 'Original') {
        const [copied] = await outDoc.copyPages(srcDoc, [i]);
        outDoc.addPage(copied);
      } else {
        const target = PAPER_DIMENSIONS[paperTarget];
        const isLandscape = srcW > srcH;
        const targetW = isLandscape ? target.height : target.width;
        const targetH = isLandscape ? target.width : target.height;

        const page = outDoc.addPage([targetW, targetH]);
        const embedded = await outDoc.embedPage(srcPage);
        const availW = targetW - marginPts * 2;
        const availH = targetH - marginPts * 2;
        const scale = Math.min(availW / srcW, availH / srcH);
        const drawW = srcW * scale;
        const drawH = srcH * scale;
        const x = (targetW - drawW) / 2;
        const y = (targetH - drawH) / 2;
        page.drawPage(embedded, { x, y, width: drawW, height: drawH });
      }
    }

    const savedBytes = await outDoc.save({
      useObjectStreams: true,
      addDefaultPage: false,
      objectsPerTick: mode === 'high_compression' ? 200 : 80,
    });

    const outBuffer = Buffer.from(savedBytes);

    if (outBuffer.length === 0) {
      return {
        buffer,
        originalSizeBytes,
        optimizedSizeBytes: originalSizeBytes,
        paperTarget,
        mode: 'none_fallback',
        fallbackUsed: true,
        engine: 'pdf-lib',
        note: 'Empty output guard triggered — preserved original clean file.',
      };
    }

    if (paperTarget === 'Original' && outBuffer.length >= originalSizeBytes) {
      return {
        buffer,
        originalSizeBytes,
        optimizedSizeBytes: originalSizeBytes,
        paperTarget,
        mode: 'none_fallback',
        fallbackUsed: true,
        engine: 'pdf-lib',
        note: 'Original file is already smaller/optimal — preserved original clean file.',
      };
    }

    return {
      buffer: outBuffer,
      originalSizeBytes,
      optimizedSizeBytes: outBuffer.length,
      paperTarget,
      mode,
      fallbackUsed: false,
      engine: 'pdf-lib',
      note: `Optimized for ${paperTarget} printing (${mode}, basic engine)`,
    };
  } catch (err) {
    return {
      buffer,
      originalSizeBytes,
      optimizedSizeBytes: originalSizeBytes,
      paperTarget,
      mode: 'none_fallback',
      fallbackUsed: true,
      engine: 'pdf-lib',
      note: `Safe fallback preserved original readable PDF (${err instanceof Error ? err.message : 'protected stream'})`,
    };
  }
}

export async function optimizeDocumentBuffer(
  buffer: Buffer,
  mimeType: string,
  filename: string,
  paperTarget: PaperTarget,
  mode: Exclude<OptimizationMode, 'none_fallback'>,
  convertImageScanToPdf = false,
  colorMode: PdfColorMode = 'original'
): Promise<{
  buffer: Buffer;
  finalMimeType: string;
  finalExtension: string;
  originalSizeBytes: number;
  optimizedSizeBytes: number;
  paperTarget: PaperTarget;
  mode: OptimizationMode;
  fallbackUsed: boolean;
  note: string;
}> {
  const lower = filename.toLowerCase();
  const isPdf = mimeType === 'application/pdf' || lower.endsWith('.pdf');
  const isPng = mimeType === 'image/png' || lower.endsWith('.png');
  const isJpg = mimeType === 'image/jpeg' || mimeType === 'image/jpg' || /\.jpe?g$/i.test(lower);

  if (isPdf) {
    const res = await reserializePdfBuffer(buffer, paperTarget, mode, colorMode);
    return {
      ...res,
      finalMimeType: 'application/pdf',
      finalExtension: '.pdf',
    };
  }

  if (convertImageScanToPdf && (isPng || isJpg)) {
    try {
      const outDoc = await PDFDocument.create();
      outDoc.setProducer('Office Management Scan-to-Print PDF Engine');
      outDoc.setCreator('Office Management');
      outDoc.setAuthor(FILE_AUTHOR_METADATA);
      const img = isPng ? await outDoc.embedPng(buffer) : await outDoc.embedJpg(buffer);
      const dims = img.scale(1);
      const targetKey = paperTarget === 'Original' ? 'A4' : paperTarget;
      const target = PAPER_DIMENSIONS[targetKey];
      const isLandscape = dims.width > dims.height;
      const targetW = isLandscape ? target.height : target.width;
      const targetH = isLandscape ? target.width : target.height;
      const margin = mode === 'print_safe_crisp' ? 24 : 18;
      const scale = Math.min((targetW - margin * 2) / dims.width, (targetH - margin * 2) / dims.height);
      const drawW = dims.width * scale;
      const drawH = dims.height * scale;

      const page = outDoc.addPage([targetW, targetH]);
      page.drawImage(img, {
        x: (targetW - drawW) / 2,
        y: (targetH - drawH) / 2,
        width: drawW,
        height: drawH,
      });

      const rawPdf = Buffer.from(await outDoc.save({ useObjectStreams: true }));
      const gsCompressed = await optimizeWithGhostscript(rawPdf, targetKey, mode, colorMode);
      const finalBuf = gsCompressed && gsCompressed.length < rawPdf.length ? gsCompressed : rawPdf;
      const usedGs = finalBuf === gsCompressed;
      const modeDesc =
        colorMode === 'ink_only_bw'
          ? 'Ink-Only B&W (White BG removed)'
          : colorMode === 'clean_gray'
            ? 'Clean White BG Grayscale'
            : GS_PRESETS[mode].label;

      return {
        buffer: finalBuf,
        finalMimeType: 'application/pdf',
        finalExtension: '.pdf',
        originalSizeBytes: buffer.length,
        optimizedSizeBytes: finalBuf.length,
        paperTarget: targetKey,
        mode,
        fallbackUsed: false,
        note: usedGs
          ? `Scan converted & compressed offline with Ghostscript (${modeDesc}, ${targetKey})`
          : `Scan embedded cleanly on ${targetKey} print page`,
      };
    } catch {
      const ext = isPng ? '.png' : '.jpg';
      return {
        buffer,
        finalMimeType: mimeType,
        finalExtension: ext,
        originalSizeBytes: buffer.length,
        optimizedSizeBytes: buffer.length,
        paperTarget,
        mode: 'none_fallback',
        fallbackUsed: true,
        note: 'Image scan preserved as original via safe fallback.',
      };
    }
  }

  const extMatch = filename.match(/\.[a-zA-Z0-9]+$/);
  return {
    buffer,
    finalMimeType: mimeType || 'application/octet-stream',
    finalExtension: extMatch ? extMatch[0].toLowerCase() : '',
    originalSizeBytes: buffer.length,
    optimizedSizeBytes: buffer.length,
    paperTarget,
    mode: 'none_fallback',
    fallbackUsed: false,
    note: 'Stored original file cleanly.',
  };
}
