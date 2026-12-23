import { generateJson } from '../services/anthropicClient.js';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import logger from './logger.js';

const require = createRequire(import.meta.url);
const pdfParse = require('pdf-parse');

const UPLOADS_ROOT = () => path.resolve(process.cwd(), '../uploads/manuscripts');

/**
 * Try to extract text from the manuscript's uploaded PDF.
 * Returns extracted text string, or null if unavailable/failed.
 */
async function extractPdfText(manuscript) {
  // Prefer finalDocument, fall back to workingDocument
  const fileName = manuscript.finalDocument?.fileName || manuscript.workingDocument?.fileName;
  if (!fileName) return null;
  const filePath = path.join(UPLOADS_ROOT(), fileName);
  if (!fs.existsSync(filePath)) return null;
  try {
    const buffer = fs.readFileSync(filePath);
    const data = await pdfParse(buffer, { max: 0 }); // max:0 = all pages
    const text = data.text?.trim();
    logger.info(`📄 Extracted ${text?.length || 0} chars from PDF: ${fileName}`);
    return text && text.length > 100 ? text : null;
  } catch (e) {
    logger.warn(`PDF extraction failed for ${fileName}: ${e.message}`);
    return null;
  }
}

const SYSTEM_PROMPT = `You are an expert academic peer reviewer for Traditional Medicine International, a journal specialising in traditional medicine, integrative health, and ethnomedicine research. Your role is to provide a structured, impartial pre-screening review of submitted manuscripts.

Evaluate the manuscript on five dimensions, each scored 1–10:
1. Methodology — rigour, reproducibility, appropriate study design
2. Clarity — writing quality, logical structure, abstract accuracy
3. Originality — novelty of contribution, differentiation from existing literature
4. Completeness — all required sections present, adequate references, ethical statement
5. Ethics & Citations — proper citation of sources, no obvious plagiarism signals, ethics compliance where applicable

Return ONLY valid JSON matching this exact schema (no markdown, no explanation outside the JSON):
{
  "overallScore": <number 1-10>,
  "recommendation": "<accept|minor-revisions|major-revisions|reject>",
  "summary": "<2-3 sentence executive summary of the paper and your overall assessment>",
  "methodology": { "score": <1-10>, "comments": "<specific feedback>" },
  "clarity": { "score": <1-10>, "comments": "<specific feedback>" },
  "originality": { "score": <1-10>, "comments": "<specific feedback>" },
  "completeness": { "score": <1-10>, "comments": "<specific feedback>" },
  "ethicsAndCitations": { "score": <1-10>, "comments": "<specific feedback>" },
  "keyStrengths": ["<strength 1>", "<strength 2>", "<strength 3>"],
  "keyWeaknesses": ["<weakness 1>", "<weakness 2>", "<weakness 3>"],
  "suggestedActions": ["<action 1>", "<action 2>", "<action 3>"]
}`;

/**
 * Run AI peer review on a manuscript.
 * Returns the parsed report object, or throws on failure.
 */
export async function runAiReview(manuscript) {
  const authorNames = (manuscript.authors || []).map(a => a.name).join(', ');
  const keywords = (manuscript.keywords || []).join(', ');

  // Try to extract full text from the uploaded PDF first
  const pdfText = await extractPdfText(manuscript);
  const sourceLabel = pdfText ? 'FULL TEXT (extracted from uploaded PDF)' : 'STORED BODY TEXT';
  const bodyText = pdfText
    ? pdfText.substring(0, 30000)  // up to ~30k chars from PDF
    : (manuscript.body || '').substring(0, 8000);

  const userContent = `
MANUSCRIPT TITLE: ${manuscript.title}
AUTHORS: ${authorNames || 'Not specified'}
KEYWORDS: ${keywords || 'Not specified'}
DISCIPLINES: ${(manuscript.disciplines || []).join(', ') || 'Not specified'}

ABSTRACT:
${manuscript.abstract || '(No abstract provided)'}

${bodyText ? `${sourceLabel}:\n${bodyText}` : '(No full text available)'}
`.trim();

  // Runs only when an editor asks (POST /api/manuscripts/:id/ai-review).
  const report = await generateJson({ system: SYSTEM_PROMPT, prompt: userContent, maxTokens: 12000 });

  // Validate required fields
  if (typeof report.overallScore !== 'number' || !report.recommendation) {
    throw new Error('AI returned incomplete report structure');
  }

  return report;
}

/**
 * Run AI review and persist result on the manuscript document.
 * Called only when an editor requests a review (triggerAiReview); never in the background.
 */
export async function runAndSaveAiReview(manuscript) {
  try {
    logger.info(`🤖 Starting AI review for ${manuscript.submissionId}`);
    const report = await runAiReview(manuscript);
    manuscript.aiReviewReport = {
      ...report,
      generatedAt: new Date(),
      status: 'done',
    };
    await manuscript.save();
    logger.info(`✅ AI review done for ${manuscript.submissionId} — score: ${report.overallScore}/10 (${report.recommendation})`);
  } catch (err) {
    logger.warn(`⚠️ AI review failed for ${manuscript.submissionId}: ${err.message}`);
    try {
      manuscript.aiReviewReport = { status: 'failed', generatedAt: new Date() };
      await manuscript.save();
    } catch (_) {}
  }
}
