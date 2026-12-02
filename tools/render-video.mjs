import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const root = resolve(new URL('..', import.meta.url).pathname);
const frames = resolve(process.env.CAPTURE_DIR || join(tmpdir(), 'paperwing-frames'));
const terminalLog = resolve(process.env.BUILD_LOG || join(root, 'tools', 'build-output.txt'));
const cardSource = resolve(process.env.CARD_PATH || '/tmp/paperwing-card.webm');
const monoFontSource = resolve(process.env.MONO_FONT || '/tmp/JetBrainsMono-Bold.ttf');
const sansFont = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const sansMonoFont = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf';
const finalOutput = join(root, 'video', 'agent-builds-a-game.mp4');
const temporary = join(tmpdir(), `paperwing-video-${process.pid}`);
const hookLength = 3;
const promptLength = 10;
const agentLength = 15;
const gameLength = 20;
const ctaLength = 5;
const clipLength = hookLength + promptLength + agentLength + gameLength + ctaLength;
const cardLength = 2.5;
const cardRest = 1.433;
const prompt = 'Build a tiny browser game: a paper plane that climbs the sunset sky. Hold to climb, release to glide, fly through the rings, dodge the storm clouds and the birds, and see how high you get. Warm sunset colours, 60fps, keyboard and tap, with a start screen, a score, and game over with restart. Single HTML file, no assets.';
let textNumber = 0;

function run(command, args) {
  console.log(`RUN ${command} ${args.join(' ')}`);
  execFileSync(command, args, { stdio: 'inherit' });
}

function wrap(text, limit) {
  const words = text.split(/\s+/).flatMap((word) => {
    const fragments = [];
    for (let offset = 0; offset < word.length; offset += limit) fragments.push(word.slice(offset, offset + limit));
    return fragments;
  });
  const rows = [];
  let row = '';
  for (const word of words) {
    if (row && `${row} ${word}`.length > limit) {
      rows.push(row);
      row = word;
    } else {
      row = row ? `${row} ${word}` : word;
    }
  }
  if (row) rows.push(row);
  return rows;
}

async function textFile(text) {
  const file = join(temporary, `text-${String(textNumber++).padStart(3, '0')}.txt`);
  await writeFile(file, text);
  return file;
}

async function addText(filters, text, file, options = {}) {
  const source = file || await textFile(text);
  const font = options.font || sansFont;
  const size = options.size || 42;
  const x = options.x || '72';
  const y = options.y || '100';
  const color = options.color || 'white';
  const enable = options.enable ? `:enable='${options.enable}'` : '';
  filters.push(`drawtext=fontfile=${font}:textfile=${source}:fontsize=${size}:fontcolor=${color}:x=${x}:y=${y}:shadowcolor=0x0b0a12@0.7:shadowx=2:shadowy=3${enable}`);
}

async function makeTextScene(name, duration, build) {
  const target = join(temporary, `${name}.mp4`);
  const filters = [];
  await build(filters);
  const filter = filters.join(',');
  run('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'warning',
    '-f', 'lavfi', '-i', `color=c=0x171520:s=1080x1920:r=30:d=${duration}`,
    '-vf', filter,
    '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
    '-pix_fmt', 'yuv420p', '-r', '30', '-movflags', '+faststart', target
  ]);
  return target;
}

async function main() {
  await mkdir(temporary, { recursive: true });
  await mkdir(dirname(finalOutput), { recursive: true });
  await copyFile(cardSource, join(temporary, 'makefun-card-9x16-transparent.webm'));
  await copyFile(monoFontSource, join(temporary, 'JetBrainsMono-Bold.ttf'));

  const hook = await makeTextScene('01-hook', hookLength, async (filters) => {
    filters.push('drawbox=x=0:y=0:w=1080:h=14:color=0xc41c83:t=fill');
    await addText(filters, 'I gave my AI agent', null, { size: 65, x: '(w-text_w)/2', y: '690', color: '0xfff9f1' });
    await addText(filters, 'ONE prompt.', null, { size: 112, x: '(w-text_w)/2', y: '790', color: '0xffcf79' });
    await addText(filters, 'A tiny game, built from a single brief.', null, { size: 30, x: '(w-text_w)/2', y: '955', color: '0xc8bdd0' });
  });

  const promptScene = await makeTextScene('02-prompt', promptLength, async (filters) => {
    filters.push('drawbox=x=0:y=0:w=1080:h=14:color=0xc41c83:t=fill');
    filters.push('drawbox=x=78:y=267:w=924:h=2:color=0x6d617b@0.8:t=fill');
    await addText(filters, 'THE PROMPT', null, { font: sansMonoFont, size: 28, x: '94', y: '215', color: '0xffcf79' });
    const lines = wrap(prompt, 43);
    const spacing = 116;
    const startY = 466;
    for (const [index, line] of lines.entries()) {
      await addText(filters, line, null, {
        font: sansMonoFont,
        size: 38,
        x: '94',
        y: String(startY + index * spacing),
        color: '0xfff9f1',
        enable: `between(t,${(0.3 + index * 0.95).toFixed(2)},${promptLength})`
      });
    }
    filters.push(`drawbox=x=94:y=${startY + lines.length * spacing}:w=21:h=40:color=0xffcf79:t=fill:enable='lt(mod(t,1),0.55)'`);
  });

  const agentScene = await makeTextScene('03-agent', agentLength, async (filters) => {
    filters.push('drawbox=x=0:y=0:w=1080:h=14:color=0xc41c83:t=fill');
    filters.push('drawbox=x=78:y=267:w=924:h=2:color=0x6d617b@0.8:t=fill');
    await addText(filters, 'AGENT WORKING  /  LIVE OUTPUT', null, { font: sansMonoFont, size: 26, x: '90', y: '215', color: '0xffcf79' });
    const sourceLines = (await readFile(terminalLog, 'utf8')).trimEnd().split('\n');
    const pages = [sourceLines.slice(0, 4), sourceLines.slice(4)].map((page) => page.flatMap((line) => wrap(line, 43)));
    if (pages.some((page) => page.length > 8)) throw new Error('Live-output page exceeds eight rows');
    const entries = pages.flatMap((page, pageIndex) => page.map((line, row) => ({ line, row, page: pageIndex })));
    for (const { line, row, page } of entries) {
      const pageStart = page * 7.5;
      const pageEnd = pageStart + 7.48;
      await addText(filters, line, null, {
        font: sansMonoFont,
        size: 34,
        x: '90',
        y: String(390 + row * 116),
        color: page === 0 && row === 0 ? '0xffcf79' : '0xfff9f1',
        enable: `between(t,${(pageStart + 0.4 + row * 0.78).toFixed(2)},${pageEnd.toFixed(2)})`
      });
    }
    filters.push("drawbox=x=90:y=1390:w=17:h=30:color=0xffcf79:t=fill:enable='lt(mod(t,1),0.5)'");
  });

  const gameScene = join(temporary, '04-gameplay.mp4');
  run('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'warning',
    '-framerate', '10', '-start_number', '0', '-i', join(frames, 'frame-%04d.png'),
    '-vf', 'fps=30,setsar=1',
    '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19',
    '-pix_fmt', 'yuv420p', '-r', '30', '-movflags', '+faststart', gameScene
  ]);

  const ctaScene = await makeTextScene('05-cta', ctaLength, async (filters) => {
    filters.push('drawbox=x=0:y=0:w=1080:h=14:color=0xc41c83:t=fill');
    await addText(filters, 'Your turn.', null, { size: 76, x: '(w-text_w)/2', y: '750', color: '0xffcf79' });
    await addText(filters, 'Come build on make.fun.', null, { size: 53, x: '(w-text_w)/2', y: '865', color: '0xfff9f1' });
  });

  const baseVideo = join(temporary, 'paperwing-base.mp4');
  const concatList = join(temporary, 'scenes.txt');
  await writeFile(concatList, [hook, promptScene, agentScene, gameScene, ctaScene].map((file) => `file '${file}'`).join('\n') + '\n');
  run('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'warning', '-f', 'concat', '-safe', '0', '-i', concatList,
    '-c:v', 'copy', '-an', '-movflags', '+faststart', baseVideo
  ]);

  const silence = join(temporary, 'silence.wav');
  run('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'warning', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
    '-t', String(clipLength), '-c:a', 'pcm_s16le', silence
  ]);

  const cardStartTime = (clipLength - cardLength).toFixed(3);
  const filter = [
    '[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30,tpad=stop_mode=clone:stop_duration=0,format=yuva420p,split[clip][soft]',
    `[soft]gblur=sigma=28,eq=saturation=0.35,fade=t=in:st=${cardStartTime}:d=0.8:alpha=1[soft]`,
    '[clip][soft]overlay[bg]',
    `[1:v]format=yuva420p,setpts=PTS-STARTPTS+${cardStartTime}/TB[card]`,
    `[bg][card]overlay=eof_action=pass,drawbox=x=208:y=1230:w=9:h=82:color=white:t=fill:enable='gte(t,${cardStartTime}+${cardRest})',drawtext=fontfile=${join(temporary, 'JetBrainsMono-Bold.ttf')}:text=rtcpv23d:fontsize=62:fontcolor=0x191419:x=210:y=1271-(ascent-descent)/2:enable='gte(t,${cardStartTime}+${cardRest})'[v]`
  ].join(';');

  console.log(`VIDEO_DIRECTION=dark terminal reveal into unaltered gameplay, then make.fun card`);
  console.log(`VIDEO_LENGTH_SECONDS=${clipLength} GAMEPLAY_SECONDS=${gameLength} CARD_START=${cardStartTime}`);
  run('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'warning', '-i', baseVideo, '-c:v', 'libvpx-vp9', '-i', cardSource,
    '-i', silence, '-filter_complex', filter, '-map', '[v]', '-map', '2:a:0',
    '-t', String(clipLength), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
    '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '96k', '-shortest',
    '-movflags', '+faststart', finalOutput
  ]);

  console.log(`VIDEO_OUTPUT=${finalOutput}`);
  console.log(`VIDEO_SIZE_BYTES=${(await (await import('node:fs/promises')).stat(finalOutput)).size}`);
  await rm(temporary, { recursive: true, force: true });
}

await main();
