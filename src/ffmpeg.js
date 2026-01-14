
const { execSync } = require('child_process');


  //Check if FFmpeg is installed on the system
 
function checkFfmpegInstalled() {
  try {
    execSync('ffmpeg -version', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Extract video metadata using ffprobe
 * 
 * @param {string} videoPath - Path to video file
 * @returns {object} - Video metadata
 */
function getVideoMetadata(videoPath) {
  const command = `ffprobe -v quiet -print_format json -show_format -show_streams "${videoPath}"`;
  
  const output = execSync(command, {
    encoding: 'utf-8',
    timeout: 60000
  });
  
  const data = JSON.parse(output);
  
  // Find video and audio streams
  let videoStream = null;
  let audioStream = null;
  
  for (const stream of (data.streams || [])) {
    if (stream.codec_type === 'video' && !videoStream) {
      videoStream = stream;
    } else if (stream.codec_type === 'audio' && !audioStream) {
      audioStream = stream;
    }
  }
  
  const format = data.format || {};
  
  // File size in MB
  const fileSizeBytes = parseInt(format.size || '0', 10);
  const fileSizeMb = Math.round((fileSizeBytes / (1024 * 1024)) * 100) / 100;
  
  // Duration
  const duration = parseFloat(format.duration || '0');
  
  // Resolution
  const width = videoStream?.width || 0;
  const height = videoStream?.height || 0;
  
  // Framerate
  let framerate = 0;
  if (videoStream?.r_frame_rate) {
    const [num, den] = videoStream.r_frame_rate.split('/');
    if (parseInt(den, 10) > 0) {
      framerate = Math.round((parseInt(num, 10) / parseInt(den, 10)) * 100) / 100;
    }
  }
  
  // Bitrate in kbps
  const bitrate = Math.floor(parseInt(format.bit_rate || '0', 10) / 1000);
  
  return {
    // Basic info
    duration: Math.round(duration * 100) / 100,
    width,
    height,
    resolution: `${width}x${height}`,
    fileSizeMb,
    
    // Codecs
    videoCodec: videoStream?.codec_name || 'unknown',
    audioCodec: audioStream?.codec_name || null,
    hasAudio: audioStream !== null,
    
    // Technical details
    bitrate,
    framerate,
    
    // Raw data for debugging
    formatName: format.format_name || 'unknown'
  };
}

/**
 * Analyze audio levels (optional - adds ~10 seconds)
 * 
 * @param {string} videoPath - Path to video file
 * @returns {object} - Audio levels
 */
function analyzeAudioLevels(videoPath) {
  try {
    const command = `ffmpeg -i "${videoPath}" -af volumedetect -f null - 2>&1`;
    const output = execSync(command, {
      encoding: 'utf-8',
      timeout: 120000
    });
    
    const meanMatch = output.match(/mean_volume:\s*([-\d.]+)\s*dB/);
    const maxMatch = output.match(/max_volume:\s*([-\d.]+)\s*dB/);
    
    return {
      meanVolume: meanMatch ? parseFloat(meanMatch[1]) : null,
      maxVolume: maxMatch ? parseFloat(maxMatch[1]) : null
    };
  } catch {
    return { meanVolume: null, maxVolume: null };
  }
}

/**
 * Detect black frames at start (checks first 5 seconds)
 * 
 * @param {string} videoPath - Path to video file
 * @returns {object} - Black frame info
 */
function detectBlackStart(videoPath) {
  try {
    const command = `ffmpeg -i "${videoPath}" -t 5 -vf "blackdetect=d=0.5:pix_th=0.1" -f null - 2>&1`;
    const output = execSync(command, {
      encoding: 'utf-8',
      timeout: 30000
    });
    
    const blackDurations = [...output.matchAll(/black_duration:\s*([\d.]+)/g)]
      .map(m => parseFloat(m[1]));
    
    const totalBlack = blackDurations.reduce((sum, d) => sum + d, 0);
    
    return {
      hasBlackIntro: totalBlack > 1,
      blackIntroDuration: Math.round(totalBlack * 100) / 100
    };
  } catch {
    return { hasBlackIntro: false, blackIntroDuration: 0 };
  }
}

module.exports = {
  checkFfmpegInstalled,
  getVideoMetadata,
  analyzeAudioLevels,
  detectBlackStart
};
