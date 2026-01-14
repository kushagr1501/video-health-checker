# Video Health Checker

A simple API that validates videos before expensive AI processing.

## Why This Exists

Before running costly AI operations on video content:
- **Validate** the input is actually usable
- **Detect** issues that will cause failures downstream
- **Estimate** processing time and complexity
- **Save money** by rejecting bad input early

This is the validation layer that should exist before any video processing pipeline.

---

## Quick Start

### Prerequisites

- **Node.js 18+**
- **FFmpeg** installed and in PATH

```bash
# Check FFmpeg is installed
ffmpeg -version
```

### Run

```bash
# Install dependencies
npm install

# Start server
npm start

# Or with auto-reload for development
npm run dev
```

Server starts at `http://localhost:3000`

### Test

```bash
# Get JSON response
curl -X POST http://localhost:3000/check \
  -H "Content-Type: application/json" \
  -d '{"url": "https://www.w3schools.com/html/mov_bbb.mp4"}'

# Download HTML report
curl "http://localhost:3000/report?url=https://www.w3schools.com/html/mov_bbb.mp4" -o report.html
```

---

## API Endpoints

### `GET /`
API information and usage instructions.

### `GET /health`
Health check - confirms API and FFmpeg are working.

```json
{
  "status": "healthy",
  "ffmpeg": "installed",
  "timestamp": "2025-01-14T10:30:00.000Z"
}
```

### `POST /check`
Analyze a video from URL and return JSON response.

**Request:**
```json
{
  "url": "https://example.com/video.mp4",
  "deepAnalysis": false
}
```

- `url` (required): Video URL to analyze
- `deepAnalysis` (optional): Set `true` for audio level analysis (slower)

**Response:**
```json
{
  "healthy": true,
  "score": 85,
  "status": "healthy",
  "canProcess": true,
  
  "video": {
    "duration": 10.03,
    "durationFormatted": "10s",
    "resolution": "320x176",
    "width": 320,
    "height": 176,
    "framerate": 25,
    "bitrate": 178,
    "fileSizeMb": 0.22,
    "videoCodec": "h264",
    "audioCodec": "aac",
    "hasAudio": true
  },
  
  "issues": [
    {
      "type": "low_resolution",
      "severity": "warning",
      "message": "Resolution 320x176 is below 480p - poor quality on modern devices"
    }
  ],
  
  "recommendations": [
    "Use a higher quality source file if available"
  ],
  
  "processing": {
    "difficulty": "easy",
    "estimatedTime": "< 30 seconds"
  },
  
  "analysisTime": "1847ms",
  "analyzedAt": "2025-01-14T10:30:00.000Z"
}
```

### `GET /report`
Generate a downloadable HTML report for a video URL.

## Sample Report Output

<img width="603" height="954" alt="image" src="https://github.com/user-attachments/assets/4b42b4da-c1f4-4b4d-bb49-c53a02f3e41b" />


The HTML report provides a clean, printable summary of video analysis results with color-coded health scores and actionable recommendations.


**Parameters:**
- `url` (required): Video URL to analyze
- `deepAnalysis` (optional): Set `true` for audio level analysis (slower)

**Example:**
```bash
# Basic report
curl "http://localhost:3000/report?url=https://www.w3schools.com/html/mov_bbb.mp4" -o report.html

# Report with deep analysis
curl "http://localhost:3000/report?url=https://www.w3schools.com/html/mov_bbb.mp4&deepAnalysis=true" -o report.html
```

The HTML report includes:
- Health score circle with color coding
- Status indicator (healthy/degraded/poor/unusable)
- Video metadata (duration, resolution, framerate, bitrate, codecs)
- Issues detected with severity levels
- Recommendations for fixes
- Processing difficulty and time estimate
- Deep analysis section (when enabled)

---

## Health Scoring

Videos are scored 0-100 based on:

| Check | Impact | Severity |
|-------|--------|----------|
| No video stream | -50 | Critical |
| Duration < 1s | -40 | Critical |
| No audio track | -25 | Error |
| Resolution < 240p | -30 | Error |
| Resolution < 480p | -15 | Warning |
| Resolution < 720p | -5 | Info |
| Framerate < 15fps | -15 | Warning |
| Low bitrate | -10 | Warning |
| Very quiet audio | -15 | Warning |
| Audio clipping | -10 | Warning |

### Status Levels

| Score | Status | Can Process? |
|-------|--------|--------------|
| 80-100 | healthy | Yes |
| 50-79 | degraded | Yes |
| 25-49 | poor | Yes (with issues) |
| 0-24 | unusable | No |

---

## Project Structure

```
video-health-checker/
├── src/
│   ├── index.js      # Express server + endpoints
│   ├── ffmpeg.js     # FFprobe wrapper
│   └── scorer.js     # Health scoring logic
├── temp/             # Temporary downloads (auto-cleaned)
├── package.json
└── README.md
```

## Quick Reference

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/` | GET | API information |
| `/health` | GET | Health check (FFmpeg status) |
| `/check` | POST | Analyze video (JSON response) |
| `/report` | GET | Download HTML report |

---

---

## Sample Videos for Testing

```bash
# Small test video (200KB) - JSON response
curl -X POST http://localhost:3000/check \
  -H "Content-Type: application/json" \
  -d '{"url": "https://www.w3schools.com/html/mov_bbb.mp4"}'

# Download HTML report
curl "http://localhost:3000/report?url=https://www.w3schools.com/html/mov_bbb.mp4" -o report.html

# With deep analysis (audio levels) - JSON response
curl -X POST http://localhost:3000/check \
  -H "Content-Type: application/json" \
  -d '{"url": "https://www.w3schools.com/html/mov_bbb.mp4", "deepAnalysis": true}'

# With deep analysis - HTML report
curl "http://localhost:3000/report?url=https://www.w3schools.com/html/mov_bbb.mp4&deepAnalysis=true" -o report.html"
```

---

## Tech Stack

| Component | Choice | Why |
|-----------|--------|-----|
| Runtime | Node.js | Fast, familiar, async I/O |
| Framework | Express | Simple, minimal, battle-tested |
| Video Analysis | FFprobe | Industry standard, free |
| Download | Axios | Streaming support, timeout handling |
| Report Generation | Inline HTML | No external dependencies, easy download |

---

## Production Considerations

For production deployment, I would add:

### Scaling
- Add Bull/Redis queue for async processing
- Support webhooks for long videos
- Add rate limiting per IP/API key

### Reliability
- Add retry logic for failed downloads
- Implement request timeout handling
- Add disk space monitoring

### Monitoring
- Structured logging with correlation IDs
- Prometheus metrics (processing time, error rates)
- Health check endpoint for load balancers

### Security
- Validate URL schemes (http/https only)
- Add file size limits before download
- Scan for malicious files

---

## Why Node.js?

I built this in Node.js to demonstrate my strongest skills. The architecture translates directly to Python:

| Node.js | Python Equivalent |
|---------|-------------------|
| Express | FastAPI |
| child_process | subprocess |
| axios | httpx |
| fs | pathlib / os |

The system design patterns are language-agnostic.

---

## Author

Kushagr Sharma

---

## License

MIT
