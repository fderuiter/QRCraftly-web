import { readFileSync } from 'fs';
import { join } from 'path';
import {
  verifyDocConstants,
  verifyReadmeAndProductBundleLimits,
  verifyReadmeUploadLimits,
  verifyScalingBundleLimits,
} from '../scripts/verify_doc_constants';
import { SYSTEM_LIMITS } from '../src/packages/scannability';
import { IMAGE_UPLOAD_LIMITS } from '../src/packages/core/security';
import { MAX_GZIPPED_SIZE_KB, MAX_PAGE_FIRST_LOAD_KB } from '../scripts/check-bundle-size.js';

describe('Automated Unit Test Verification for Centralized Constants', () => {
  it('should document the correct file upload limits and formats in README.md', () => {
    const readmeContent = readFileSync(join(import.meta.dirname, '../README.md'), 'utf8');
    expect(verifyReadmeUploadLimits(readmeContent)).toEqual([]);
  });

  it('should document the CI bundle size limit from scripts/check-bundle-size.js in SCALING.md', () => {
    const scalingContent = readFileSync(join(import.meta.dirname, '../docs/public/SCALING.md'), 'utf8');
    expect(verifyScalingBundleLimits(scalingContent)).toEqual([]);
  });

  it('should document the CI bundle size limit from scripts/check-bundle-size.js in README.md and product.md', () => {
    const readmeContent = readFileSync(join(import.meta.dirname, '../README.md'), 'utf8');
    const productContent = readFileSync(join(import.meta.dirname, '../product.md'), 'utf8');
    expect(verifyReadmeAndProductBundleLimits(readmeContent, productContent)).toEqual([]);
  });

  it('passes end-to-end repository doc constant verification', () => {
    expect(verifyDocConstants()).toEqual([]);
  });

  it('reports issues when documented limits in README.md, product.md, or SCALING.md drift from code', () => {
    const readmeContent = readFileSync(join(import.meta.dirname, '../README.md'), 'utf8');
    const productContent = readFileSync(join(import.meta.dirname, '../product.md'), 'utf8');
    const scalingContent = readFileSync(join(import.meta.dirname, '../docs/public/SCALING.md'), 'utf8');

    const badLogoReadme = readmeContent.replace(
      `Maximum logo size is ${SYSTEM_LIMITS.MAX_LOGO_SIZE * 100}%`,
      'Maximum logo size is 99%',
    );
    expect(verifyReadmeUploadLimits(badLogoReadme)).toEqual([
      expect.objectContaining({ file: 'README.md' }),
    ]);

    const badSizeReadme = readmeContent.replace(
      `Maximum file size is ${IMAGE_UPLOAD_LIMITS.MAX_FILE_UPLOAD_MB}MB`,
      'Maximum file size is 999MB',
    );
    expect(verifyReadmeUploadLimits(badSizeReadme)).toEqual([
      expect.objectContaining({ file: 'README.md' }),
    ]);

    const staleBundleReadme = `${readmeContent}\nNote: old 3MB limit\n`;
    expect(verifyReadmeAndProductBundleLimits(staleBundleReadme, productContent)).toEqual([
      expect.objectContaining({ file: 'README.md' }),
    ]);

    const badProduct = productContent.replace(
      `<= ${MAX_PAGE_FIRST_LOAD_KB} KB gzipped`,
      '<= 999 KB gzipped',
    );
    expect(verifyReadmeAndProductBundleLimits(readmeContent, badProduct)).toEqual([
      expect.objectContaining({ file: 'product.md' }),
    ]);

    const badScaling = scalingContent.replace(
      `A loose **${MAX_GZIPPED_SIZE_KB} KB** ceiling`,
      'A loose **9999 KB** ceiling',
    );
    expect(verifyScalingBundleLimits(badScaling)).toEqual([
      expect.objectContaining({ file: 'docs/public/SCALING.md' }),
    ]);
  });
});
