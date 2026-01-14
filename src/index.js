
const express = require('express');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const { checkFfmpegInstalled, getVideoMetadata, analyzeAudioLevels, detectBlackStart } = require('./ffmpeg');
const { calculateHealthScore, generateRecommendations } = require('./scorer');

const app = express();
const PORT = process.env.PORT || 3000;
const TEMP_DIR = path.join(__dirname, '..', 'temp');

fs.mkdirSync(TEMP_DIR, { recursive: true });

app.use(express.json());

app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} | ${req.method} ${req.path}`);
  next();
});

/**
 * Download video from URL to temp file
 */
async function downloadVideo(url, filename) {
  const filePath = path.join(TEMP_DIR, filename);
  
  const response = await axios({
    method: 'GET',
    url: url,
    responseType: 'stream',
    timeout: 120000, // 2 minute timeout
    maxRedirects: 5,
    headers: {
      'User-Agent': 'VideoHealthChecker/1.0'
    }
  });

  const writer = fs.createWriteStream(filePath);
  response.data.pipe(writer);

  await new Promise((resolve, reject) => {
    writer.on('finish', resolve);
    writer.on('error', reject);
  });

  return filePath;
}

/**
 * Delete temp file (silent fail)
 */
function cleanup(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (err) {
    console.warn('Cleanup warning:', err.message);
  }
}

app.get('/', (req, res) => {
  res.json({
    name: 'Video Health Checker',
    version: '1.0.0',
    description: 'Validate videos before expensive AI processing',
    endpoints: {
      'POST /check': 'Check video health from URL (JSON response)',
      'GET /report': 'Download HTML report for a video URL',
      'GET /health': 'API health check'
    },
    usage: {
      check: {
        method: 'POST',
        path: '/check',
        body: { url: 'https://example.com/video.mp4' }
      },
      report: {
        method: 'GET',
        path: '/report',
        params: { url: 'https://example.com/video.mp4', deepAnalysis: 'true (optional)' }
      }
    }
  });
});


app.get('/health', (req, res) => {
  const ffmpegOk = checkFfmpegInstalled();
  
  res.json({
    status: ffmpegOk ? 'healthy' : 'degraded',
    ffmpeg: ffmpegOk ? 'installed' : 'missing',
    timestamp: new Date().toISOString()
  });
});

app.post('/check', async (req, res) => {
  const startTime = Date.now();
  let videoPath = null;

  try {
    const { url, deepAnalysis = false } = req.body;

    // Validate input
    if (!url) {
      return res.status(400).json({
        error: 'Missing required field: url',
        usage: { url: 'https://example.com/video.mp4' }
      });
    }

    // Validate URL format
    try {
      new URL(url);
    } catch {
      return res.status(400).json({
        error: 'Invalid URL format'
      });
    }

    // Check FFmpeg is installed
    if (!checkFfmpegInstalled()) {
      return res.status(500).json({
        error: 'FFmpeg is not installed on the server',
        hint: 'Install FFmpeg: https://ffmpeg.org/download.html'
      });
    }

    console.log(`[Check] Starting analysis for: ${url}`);

    // Generate temp filename
    const ext = path.extname(url.split('?')[0]) || '.mp4';
    const filename = `${uuidv4()}${ext}`;

    // Download video
    console.log('[Check] Downloading video...');
    videoPath = await downloadVideo(url, filename);
    console.log('[Check] Download complete');

    // Get basic metadata (fast)
    console.log('[Check] Extracting metadata...');
    const metadata = getVideoMetadata(videoPath);
    console.log(`[Check] Duration: ${metadata.duration}s, Resolution: ${metadata.resolution}`);

    // Optional deep analysis (slower)
    let audioLevels = {};
    let blackFrames = {};

    if (deepAnalysis) {
      console.log('[Check] Running deep analysis...');
      audioLevels = analyzeAudioLevels(videoPath);
      blackFrames = detectBlackStart(videoPath);
    }

    // Calculate health score
    console.log('[Check] Calculating health score...');
    const healthResult = calculateHealthScore(metadata, audioLevels, blackFrames);
    const recommendations = generateRecommendations(healthResult, metadata);

    // Calculate processing time
    const processingTime = Date.now() - startTime;
    console.log(`[Check] Complete in ${processingTime}ms`);

    // Build response
    const response = {
      // Health summary
      healthy: healthResult.status === 'healthy',
      score: healthResult.score,
      status: healthResult.status,
      canProcess: healthResult.canProcess,

      // Video info
      video: {
        duration: metadata.duration,
        durationFormatted: formatDuration(metadata.duration),
        resolution: metadata.resolution,
        width: metadata.width,
        height: metadata.height,
        framerate: metadata.framerate,
        bitrate: metadata.bitrate,
        fileSizeMb: metadata.fileSizeMb,
        videoCodec: metadata.videoCodec,
        audioCodec: metadata.audioCodec,
        hasAudio: metadata.hasAudio
      },

      // Issues and recommendations
      issues: healthResult.issues,
      recommendations,

      // Processing estimates
      processing: {
        difficulty: healthResult.processingDifficulty,
        estimatedTime: estimateProcessingTime(metadata.duration)
      },

      // Meta
      analysisTime: `${processingTime}ms`,
      analyzedAt: new Date().toISOString()
    };

    // Add deep analysis results if performed
    if (deepAnalysis) {
      response.audio = {
        meanVolume: audioLevels.meanVolume,
        maxVolume: audioLevels.maxVolume
      };
      response.intro = {
        hasBlackIntro: blackFrames.hasBlackIntro,
        blackIntroDuration: blackFrames.blackIntroDuration
      };
    }

    res.json(response);

  } catch (error) {
    console.error('[Check] Error:', error.message);

    // Handle specific error types
    if (error.code === 'ENOTFOUND' || error.code === 'ECONNREFUSED') {
      return res.status(400).json({
        error: 'Could not reach the video URL',
        details: error.message
      });
    }

    if (error.response?.status === 404) {
      return res.status(400).json({
        error: 'Video not found at the provided URL',
        status: 404
      });
    }

    if (error.response?.status === 403) {
      return res.status(400).json({
        error: 'Access denied to video URL',
        status: 403
      });
    }

    if (error.message?.includes('ffprobe')) {
      return res.status(422).json({
        error: 'Could not analyze video - file may be corrupted or unsupported format',
        details: error.message
      });
    }

    res.status(500).json({
      error: 'Failed to analyze video',
      details: error.message
    });

  } finally {
    // Always cleanup temp file
    if (videoPath) {
      cleanup(videoPath);
    }
  }
});

app.get('/report', async (req, res) => {
  let videoPath = null; // Initialize at the top level
  
  try {
    const { url, deepAnalysis = false } = req.query;

    if (!url) {
      return res.status(400).send('Missing required parameter: url');
    }

    try {
      new URL(url);
    } catch {
      return res.status(400).send('Invalid URL format');
    }

    if (!checkFfmpegInstalled()) {
      return res.status(500).send('FFmpeg is not installed on the server');
    }

    console.log(`[Report] Starting report generation for: ${url}`);

    const ext = path.extname(url.split('?')[0]) || '.mp4';
    const filename = `${uuidv4()}${ext}`;

    try {
      // Download video and capture the returned path
      console.log('[Report] Downloading video...');
      videoPath = await downloadVideo(url, filename);
      console.log('[Report] Download complete');
      
      console.log('[Report] Extracting metadata...');
      const metadata = getVideoMetadata(videoPath);

      let audioLevels = {};
      let blackFrames = {};

      if (deepAnalysis) {
        console.log('[Report] Running deep analysis...');
        audioLevels = analyzeAudioLevels(videoPath);
        blackFrames = detectBlackStart(videoPath);
      }

      const healthResult = calculateHealthScore(metadata, audioLevels, blackFrames);
      const recommendations = generateRecommendations(healthResult, metadata);

      console.log('[Report] Generating HTML report...');
      const htmlReport = generateHtmlReport(url, metadata, healthResult, recommendations, audioLevels, blackFrames, deepAnalysis);

      res.setHeader('Content-Type', 'text/html');
      res.setHeader('Content-Disposition', `attachment; filename="video-health-report-${Date.now()}.html"`);
      res.send(htmlReport);
      
      console.log('[Report] Report sent successfully');
      
    } finally {
      cleanup(videoPath);
    }
    
  } catch (error) {
    console.error('[Report] Error:', error.message);
    
    // Handle specific error types with better messages
    if (error.code === 'ENOTFOUND' || error.code === 'ECONNREFUSED') {
      return res.status(400).send(`Error: Could not reach the video URL - ${error.message}`);
    }

    if (error.response?.status === 404) {
      return res.status(400).send('Error: Video not found at the provided URL (404)');
    }

    if (error.response?.status === 403) {
      return res.status(400).send('Error: Access denied to video URL (403)');
    }

    if (error.message?.includes('ffprobe')) {
      return res.status(422).send(`Error: Could not analyze video - file may be corrupted or unsupported format. Details: ${error.message}`);
    }
    
    res.status(500).send(`Error generating report: ${error.message}`);
  }
});
function generateHtmlReport(url, metadata, healthResult, recommendations, audioLevels, blackFrames, deepAnalysis) {
  const scoreColor = healthResult.score >= 80 ? '#10b981' : healthResult.score >= 50 ? '#f59e0b' : '#ef4444';
  const statusColor = healthResult.status === 'healthy' ? '#10b981' : healthResult.status === 'degraded' ? '#f59e0b' : healthResult.status === 'poor' ? '#f97316' : '#ef4444';

  let issuesHtml = healthResult.issues.map(issue => {
    const issueColor = issue.severity === 'critical' ? '#dc2626' : issue.severity === 'error' ? '#ef4444' : issue.severity === 'warning' ? '#f59e0b' : '#6b7280';
    return `<div style="margin-bottom: 12px; padding: 10px; border-left: 4px solid ${issueColor}; background: #fef2f2;">
      <strong style="color: ${issueColor};">${issue.severity.toUpperCase()}</strong>
      <p style="margin: 4px 0 0 0; color: #374151;">${issue.message}</p>
    </div>`;
  }).join('');

  let recommendationsHtml = recommendations.map(rec => `<li style="margin-bottom: 8px; padding-left: 8px;">${rec}</li>`).join('');

  let deepAnalysisHtml = '';
  if (deepAnalysis) {
    deepAnalysisHtml = `
    <div style="background: #f9fafb; padding: 20px; border-radius: 8px; margin-bottom: 24px;">
      <h3 style="margin: 0 0 16px 0; font-size: 18px; color: #1f2937;">📊 Deep Analysis</h3>
      
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px;">
        ${audioLevels.meanVolume !== null ? `
        <div>
          <p style="margin: 0 0 4px 0; font-size: 12px; color: #6b7280;">Mean Volume</p>
          <p style="margin: 0; font-size: 18px; font-weight: 600; color: #1f2937;">${audioLevels.meanVolume.toFixed(1)} dB</p>
        </div>` : ''}
        
        ${audioLevels.maxVolume !== null ? `
        <div>
          <p style="margin: 0 0 4px 0; font-size: 12px; color: #6b7280;">Max Volume</p>
          <p style="margin: 0; font-size: 18px; font-weight: 600; color: ${audioLevels.maxVolume >= -0.5 ? '#ef4444' : '#10b981'};">${audioLevels.maxVolume.toFixed(1)} dB</p>
        </div>` : ''}
        
        <div>
          <p style="margin: 0 0 4px 0; font-size: 12px; color: #6b7280;">Black Intro</p>
          <p style="margin: 0; font-size: 18px; font-weight: 600; color: #1f2937;">${blackFrames.hasBlackIntro ? `${blackFrames.blackIntroDuration}s` : 'None'}</p>
        </div>
      </div>
    </div>`;
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Video Health Report</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f3f4f6; padding: 40px 20px; }
    .container { max-width: 800px; margin: 0 auto; }
    .header { background: white; padding: 32px; border-radius: 12px; margin-bottom: 24px; box-shadow: 0 1px 3px rgba(0,0,0,0.1); }
    .card { background: white; padding: 24px; border-radius: 12px; margin-bottom: 16px; box-shadow: 0 1px 3px rgba(0,0,0,0.1); }
    h1 { font-size: 28px; margin-bottom: 8px; color: #1f2937; }
    .subtitle { color: #6b7280; font-size: 14px; margin-bottom: 24px; }
    .score-section { display: flex; align-items: center; gap: 24px; }
    .score-circle { width: 120px; height: 120px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 48px; font-weight: bold; color: white; }
    .score-info { flex: 1; }
    .status { font-size: 24px; font-weight: 600; margin-bottom: 8px; }
    .can-process { padding: 6px 12px; border-radius: 20px; font-size: 12px; font-weight: 600; }
    .can-process.yes { background: #d1fae5; color: #065f46; }
    .can-process.no { background: #fee2e2; color: #991b1b; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
    .metric { }
    .metric-label { font-size: 12px; color: #6b7280; margin-bottom: 4px; }
    .metric-value { font-size: 18px; font-weight: 600; color: #1f2937; }
    .section-title { font-size: 18px; margin-bottom: 16px; color: #1f2937; }
    .recommendations { list-style: none; }
    .recommendations li { padding: 12px; background: #ecfdf5; border-radius: 8px; color: #064e3b; }
    .footer { text-align: center; color: #6b7280; font-size: 12px; margin-top: 32px; }
    .url { font-family: monospace; font-size: 12px; color: #6b7280; word-break: break-all; }
    @media print { body { background: white; } }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>🎬 Video Health Report</h1>
      <p class="subtitle">Generated on ${new Date().toLocaleString()}</p>
      
      <div class="score-section">
        <div class="score-circle" style="background: ${scoreColor};">${healthResult.score}</div>
        <div class="score-info">
          <div class="status" style="color: ${statusColor};">${healthResult.status.toUpperCase()}</div>
          <span class="can-process ${healthResult.canProcess ? 'yes' : 'no'}">
            ${healthResult.canProcess ? '✓ Can Process' : '✗ Cannot Process'}
          </span>
          <div style="margin-top: 12px;">
            <p class="url">URL: ${url}</p>
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <h3 class="section-title">📹 Video Information</h3>
      <div class="grid">
        <div class="metric">
          <p class="metric-label">Duration</p>
          <p class="metric-value">${formatDuration(metadata.duration)}</p>
        </div>
        <div class="metric">
          <p class="metric-label">Resolution</p>
          <p class="metric-value">${metadata.resolution}</p>
        </div>
        <div class="metric">
          <p class="metric-label">Framerate</p>
          <p class="metric-value">${metadata.framerate} fps</p>
        </div>
        <div class="metric">
          <p class="metric-label">Bitrate</p>
          <p class="metric-value">${metadata.bitrate} kbps</p>
        </div>
        <div class="metric">
          <p class="metric-label">File Size</p>
          <p class="metric-value">${metadata.fileSizeMb} MB</p>
        </div>
        <div class="metric">
          <p class="metric-label">Video Codec</p>
          <p class="metric-value">${metadata.videoCodec}</p>
        </div>
        <div class="metric">
          <p class="metric-label">Audio Codec</p>
          <p class="metric-value">${metadata.audioCodec || 'None'}</p>
        </div>
        <div class="metric">
          <p class="metric-label">Audio</p>
          <p class="metric-value">${metadata.hasAudio ? '✓ Yes' : '✗ No'}</p>
        </div>
      </div>
    </div>

    ${deepAnalysisHtml}

    <div class="card">
      <h3 class="section-title">⚠️ Issues Detected (${healthResult.issues.length})</h3>
      ${issuesHtml || '<p style="color: #6b7280;">No issues detected</p>'}
    </div>

    <div class="card">
      <h3 class="section-title">💡 Recommendations</h3>
      <ul class="recommendations">
        ${recommendationsHtml}
      </ul>
    </div>

    <div class="card">
      <h3 class="section-title">⚙️ Processing Estimate</h3>
      <div class="grid">
        <div class="metric">
          <p class="metric-label">Difficulty</p>
          <p class="metric-value" style="text-transform: capitalize;">${healthResult.processingDifficulty}</p>
        </div>
        <div class="metric">
          <p class="metric-label">Estimated Time</p>
          <p class="metric-value">${estimateProcessingTime(metadata.duration)}</p>
        </div>
      </div>
    </div>

    <div class="footer">
      <p>Generated by Video Health Checker API v1.0.0</p>
    </div>
  </div>
</body>
</html>`;
}

function formatDuration(seconds) {
  if (seconds < 60) {
    return `${Math.round(seconds)}s`;
  } else if (seconds < 3600) {
    const mins = Math.floor(seconds / 60);
    const secs = Math.round(seconds % 60);
    return `${mins}m ${secs}s`;
  } else {
    const hours = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    return `${hours}h ${mins}m`;
  }
}


// Estimate processing time based on duration
function estimateProcessingTime(duration) {
  const estimatedSeconds = duration * 0.15;
  
  if (estimatedSeconds < 30) {
    return '< 30 seconds';
  } else if (estimatedSeconds < 60) {
    return '~1 minute';
  } else if (estimatedSeconds < 300) {
    return `~${Math.round(estimatedSeconds / 60)} minutes`;
  } else {
    return `~${Math.round(estimatedSeconds / 60)} minutes (consider chunking)`;
  }
}


// 404 handler
app.use((req, res) => {
  res.status(404).json({
    error: 'Endpoint not found',
    path: req.path,
    availableEndpoints: ['GET /', 'GET /health', 'POST /check', 'GET /report']
  });
});

//  error handler
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({
    error: 'Internal server error',
    message: err.message
  });
});


app.listen(PORT, () => {
  console.log('');
  console.log('   Video Health Checker API    ');
  console.log('');
  console.log(`  Server:  http://localhost:${PORT}`);
  console.log('');
  console.log('  Endpoints:');
  console.log(`    GET  http://localhost:${PORT}/        - API info`);
  console.log(`    GET  http://localhost:${PORT}/health  - Health check`);
  console.log(`    POST http://localhost:${PORT}/check   - Analyze video (JSON)`);
  console.log(`    GET  http://localhost:${PORT}/report  - Download HTML report`);
  console.log('');
  console.log(' Demo testing  with:');
  console.log(`    curl -X POST http://localhost:${PORT}/check \\`);
  console.log('      -H "Content-Type: application/json" \\');
  console.log('      -d "{\\"url\\": \\"https://www.w3schools.com/html/mov_bbb.mp4\\"}"');
  console.log('');
  console.log(`    curl "http://localhost:${PORT}/report?url=https://www.w3schools.com/html/mov_bbb.mp4" -o report.html`);
  console.log('');
  console.log('  FFmpeg:', checkFfmpegInstalled() ? '✓ Installed' : '✗ Not found');
  console.log('');
  console.log('────────────────────────────────────────');
  console.log('');
});
