

/**
 * 
 * @param {object} metadata - Video metadata from ffprobe
 * @param {object} audioLevels - Audio analysis results
 * @param {object} blackFrames - Black frame detection results
 * @returns {object} - Health assessment
 */
function calculateHealthScore(metadata, audioLevels = {}, blackFrames = {}) {
  let score = 100;
  const issues = [];
  const warnings = [];
  const info = [];

 
  // No video stream
  if (!metadata.width || !metadata.height) {
    score -= 50;
    issues.push({
      type: 'no_video_stream',
      severity: 'critical',
      message: 'No valid video stream detected'
    });
  }

  // Corrupted or too short
  if (metadata.duration < 1) {
    score -= 40;
    issues.push({
      type: 'too_short',
      severity: 'critical',
      message: 'Video is less than 1 second - likely corrupted or invalid'
    });
  }

  // No audio (critical for most content)
  if (!metadata.hasAudio) {
    score -= 25;
    issues.push({
      type: 'no_audio',
      severity: 'error',
      message: 'No audio track found - most platforms require audio'
    });
  }



  const height = metadata.height;

  if (height < 240) {
    score -= 30;
    issues.push({
      type: 'very_low_resolution',
      severity: 'error',
      message: `Resolution ${metadata.resolution} is extremely low - unusable quality`
    });
  } else if (height < 480) {
    score -= 15;
    warnings.push({
      type: 'low_resolution',
      severity: 'warning',
      message: `Resolution ${metadata.resolution} is below 480p - poor quality on modern devices`
    });
  } else if (height < 720) {
    score -= 5;
    info.push({
      type: 'sd_resolution',
      severity: 'info',
      message: `Resolution ${metadata.resolution} is SD - HD recommended for better quality`
    });
  }
  //framerate 
  if (metadata.framerate > 0 && metadata.framerate < 15) {
    score -= 15;
    warnings.push({
      type: 'low_framerate',
      severity: 'warning',
      message: `Framerate ${metadata.framerate}fps is very low - video will appear choppy`
    });
  } else if (metadata.framerate > 0 && metadata.framerate < 24) {
    score -= 5;
    info.push({
      type: 'below_standard_framerate',
      severity: 'info',
      message: `Framerate ${metadata.framerate}fps is below standard 24fps`
    });
  }

  // BITRATE CHECKS

  if (metadata.bitrate > 0) {
    const bitratePerPixel = metadata.bitrate / (metadata.width * metadata.height);
    
    if (bitratePerPixel < 0.01) {
      score -= 10;
      warnings.push({
        type: 'low_bitrate',
        severity: 'warning',
        message: `Bitrate ${metadata.bitrate}kbps is low for ${metadata.resolution} - may have compression artifacts`
      });
    }
  }

  // AUDIO CHECKS

  if (audioLevels.meanVolume !== null) {
    if (audioLevels.meanVolume < -40) {
      score -= 15;
      warnings.push({
        type: 'very_quiet_audio',
        severity: 'warning',
        message: `Audio is very quiet (${audioLevels.meanVolume.toFixed(1)}dB) - may be inaudible`
      });
    } else if (audioLevels.meanVolume < -30) {
      score -= 5;
      info.push({
        type: 'quiet_audio',
        severity: 'info',
        message: `Audio is quiet (${audioLevels.meanVolume.toFixed(1)}dB) - consider normalizing`
      });
    }

    if (audioLevels.maxVolume !== null && audioLevels.maxVolume >= -0.5) {
      score -= 10;
      warnings.push({
        type: 'audio_clipping',
        severity: 'warning',
        message: `Audio peaks at ${audioLevels.maxVolume.toFixed(1)}dB - likely has clipping distortion`
      });
    }
  }

  // BLACK FRAME CHECKS

  if (blackFrames.hasBlackIntro && blackFrames.blackIntroDuration > 2) {
    score -= 5;
    info.push({
      type: 'long_black_intro',
      severity: 'info',
      message: `${blackFrames.blackIntroDuration}s of black frames at start - consider trimming`
    });
  }

  // DURATION CHECKS

  if (metadata.duration > 7200) { // 2 hours
    info.push({
      type: 'very_long',
      severity: 'info',
      message: `Video is ${Math.round(metadata.duration / 60)} minutes - processing will take significant time`
    });
  }

  // CALCULATE FINAL SCORE

  score = Math.max(0, Math.min(100, score));

  // Determine overall health status
  let status;
  let canProcess;

  if (score >= 80) {
    status = 'healthy';
    canProcess = true;
  } else if (score >= 50) {
    status = 'degraded';
    canProcess = true;
  } else if (score >= 25) {
    status = 'poor';
    canProcess = true;
  } else {
    status = 'unusable';
    canProcess = false;
  }

  // Estimate processing difficulty
  let processingDifficulty;
  if (metadata.duration < 300 && score >= 70) {
    processingDifficulty = 'easy';
  } else if (metadata.duration < 1800 && score >= 50) {
    processingDifficulty = 'standard';
  } else {
    processingDifficulty = 'complex';
  }

  return {
    score,
    status,
    canProcess,
    processingDifficulty,
    issues: [...issues, ...warnings, ...info]
  };
}

/**
 * Generate recommendations based on issues basic version 
 * 
 * @param {object} healthResult - Health assessment result
 * @param {object} metadata - Video metadata
 * @returns {string[]} - Array of recommendations
 */
function generateRecommendations(healthResult, metadata) {
  const recommendations = [];

  for (const issue of healthResult.issues) {
    switch (issue.type) {
      case 'no_audio':
        recommendations.push('Add an audio track before processing - even silence is better than no track');
        break;
      case 'very_low_resolution':
      case 'low_resolution':
        recommendations.push('Use a higher quality source file if available');
        break;
      case 'low_framerate':
        recommendations.push('Re-export from source at 24fps or higher');
        break;
      case 'low_bitrate':
        recommendations.push('Re-encode with higher bitrate or use original source');
        break;
      case 'very_quiet_audio':
      case 'quiet_audio':
        recommendations.push('Normalize audio to -16dB LUFS: ffmpeg -i input.mp4 -af loudnorm=I=-16 output.mp4');
        break;
      case 'audio_clipping':
        recommendations.push('Apply limiter to fix clipping: ffmpeg -i input.mp4 -af alimiter=limit=0.95 output.mp4');
        break;
      case 'long_black_intro':
        recommendations.push('Trim black frames from start to reduce processing time');
        break;
    }
  }

 
  const unique = [...new Set(recommendations)];

  if (unique.length === 0 && healthResult.status === 'healthy') {
    unique.push('Video is ready for processing - no issues detected');
  }

  return unique;
}

module.exports = {
  calculateHealthScore,
  generateRecommendations
};
