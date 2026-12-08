/*
    QRCraftly
    Copyright (C) 2025-2026 fderuiter

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

export {
  generateQRSvg,
  PayloadRejectedError,
  rasterizeSvgToCanvas,
  validateSvgScannability,
  preflightLogoCheck,
  type LogoPreflightResult,
} from './lib/svgExport';
export { generateQREps, convertSvgToEps } from './lib/epsExport';
export { generateQRPdf, convertSvgToPdf } from './lib/pdfExport';
export { parseColor, parseTransform, readSvgScene } from './scene';
export { formatNum, shadingDictionary, textWidth, toLatin1Codes } from './lib/vectorScene';
export {
  alphaToMask,
  decodeSceneImages,
  MissingImageError,
  splitAlpha,
  type ImageDecoder,
  type VectorExportOptions,
} from './lib/vectorImages';
export { SvgContext } from './lib/svgContext';
export { drawWithTemplate, SOCIAL_DIMENSIONS } from './lib/templateRenderer';
export {
  renderQRRaster,
  preloadRasterAssets,
  type RenderQRRasterOptions,
  type PreloadedRasterAssets,
} from './lib/rasterExport';
export { parseSvgPath, type PathCommandVisitor } from './lib/pathParser';
export {
  cleanCardText,
  paintWalletCard,
  planWalletCard,
  renderWalletCard,
  walletRefusalReason,
  WALLET_CARD_SIZE,
  WALLET_CARD_TEXT_LIMITS,
  type MeasureText,
  type WalletCardContext,
  type WalletCardLine,
  type WalletCardPlan,
  type WalletCardText,
} from './lib/walletCard';

// In-memory cache of logo images as data URLs, shared by the preview and SVG export
export { getCachedAsset, setCachedAsset, clearAssetCache, convertImageToBase64 } from './lib/assetCache';
