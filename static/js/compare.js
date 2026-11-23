(function () {
  'use strict';

  const VIDEO_ROOT = 'videos';

  const FLYTHROUGHS = {
    mipnerf360: {
      players: [{ dataset: 'mipnerf360' }],
      scenes: [
        { id: 'counter', label: 'Counter' },
        { id: 'bonsai', label: 'Bonsai' },
        { id: 'garden', label: 'Garden' },
        { id: 'room', label: 'Room' },
        { id: 'flowers', label: 'Flowers' },
        { id: 'bicycle', label: 'Bicycle' },
        { id: 'stump', label: 'Stump' },
        { id: 'treehill', label: 'Treehill' },
        { id: 'kitchen', label: 'Kitchen' },
      ],
    },
    shelly: {
      players: [{ dataset: 'shelly' }],
      scenes: [
        { id: 'fernvase', label: 'Fernvase' },
        { id: 'horse', label: 'Horse' },
        { id: 'khady', label: 'Khady' },
        { id: 'kitten', label: 'Kitten' },
        { id: 'pug', label: 'Pug' },
        { id: 'woolly', label: 'Woolly' },
      ],
    },
    fuzzy: {
      players: [{ dataset: 'fuzzy' }],
      scenes: [
        { id: 'cactus1', label: 'Cactus 1' },
        { id: 'cactus2', label: 'Cactus 2' },
        { id: 'dinosaur', label: 'Dinosaur' },
        { id: 'flowers', label: 'Flowers' },
        { id: 'fur', label: 'Fur' },
        { id: 'kiwi', label: 'Kiwi' },
        { id: 'tawashi', label: 'Tawashi' },
        { id: 'textiles', label: 'Textiles' },
      ],
    },
    hair: {
      players: [
        { dataset: 'hair_gt', title: 'Ground truth strands', single: true },
        { dataset: 'hair_gh', title: 'Gaussian Haircut' },
        { dataset: 'hair_ours', title: 'Ours, Gaussian Kernel' },
      ],
      scenes: [
        { id: '381', label: '381', tooltip: 'chin-length bob, straight' },
        { id: '310', label: '310', tooltip: 'short, straight, fringe' },
        { id: '319', label: '319', tooltip: 'short, straight, swept up' },
        { id: '261', label: '261', tooltip: 'short, curly' },
        { id: '380', label: '380', tooltip: 'shoulder-length, straight' },
        { id: '107', label: '107', tooltip: 'long, straight' },
        { id: '108', label: '108', tooltip: 'long, wavy, voluminous' },
        { id: '147', label: '147', tooltip: 'long, half-up' },
        { id: 'curly', label: 'Curly' },
      ],
    },
  };

  const MAX_DRIFT = 1 / 60;
  const HAVE_CURRENT_DATA = 2;
  const HAS_FRAME_CALLBACK = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function playQuietly(video, onBlocked) {
    const promise = video.play();
    if (promise) {
      promise.catch(function (error) {
        if (error && error.name === 'NotAllowedError' && onBlocked) onBlocked();
      });
    }
  }

  function seekToStart(video) {
    return new Promise((resolve) => {
      if (video.error) {
        resolve();
        return;
      }
      const finish = () => {
        video.removeEventListener('seeked', seeked);
        video.removeEventListener('error', finish);
        resolve();
      };
      const seeked = () => {
        if (!video.seeking) finish();
      };
      const seek = () => {
        video.addEventListener('seeked', seeked);
        video.currentTime = 0;
      };
      if (video.readyState === 0) {
        resolve();
        return;
      }
      video.addEventListener('error', finish);
      seek();
    });
  }

  class ComparePlayer {
    constructor(parent, title, single) {
      this.single = Boolean(single); // True for a single-stream video.
      this.split = 0.5; // Split position as a fraction of the canvas width.
      this.scale = 1; // Canvas pixels per CSS pixel.
      this.frameRequest = null; // Handle of the pending requestVideoFrameCallback.
      this.loopRequest = null; // Handle of the requestAnimationFrame loop (fallback).
      this.redrawRequest = null; // Handle of a pending redraw after a split change.
      this.onVideoFrame = null; // Function that runs after each new video frame.

      const figure = element('figure', this.single ? 'player player-single-stream' : 'player');
      if (title) figure.appendChild(element('figcaption', 'player-title', title));

      this.stage = element('div', 'player-stage');
      this.video = element('video', 'player-video');
      this.canvas = element('canvas', 'player-canvas');
      this.ctx = this.canvas.getContext('2d');
      this.loading = element('div', 'player-loading', 'Loading…');
      this.playButton = element('button', 'player-play');
      this.playButton.type = 'button';
      this.playButton.setAttribute('aria-label', 'Play');
      this.playButton.hidden = true;

      const video = this.video;
      video.muted = true;
      video.defaultMuted = true;
      video.loop = true;
      video.playsInline = true;
      video.autoplay = true;
      video.preload = 'auto';
      video.setAttribute('aria-hidden', 'true');

      const labels = this.single ? [] : [
        element('span', 'player-label player-label-left', 'Render'),
        element('span', 'player-label player-label-right', 'Primitives'),
      ];
      this.stage.append(video, this.canvas, ...labels, this.loading, this.playButton);
      figure.appendChild(this.stage);
      parent.appendChild(figure);

      video.addEventListener('loadedmetadata', () => this.resize());
      video.addEventListener('loadeddata', () => this.draw());
      video.addEventListener('seeked', () => this.draw());
      if (!HAS_FRAME_CALLBACK) video.addEventListener('play', () => this.startLoop());
      new ResizeObserver(() => this.resize()).observe(this.stage);

      if (this.single) return;
      const follow = (event) => {
        const rect = this.canvas.getBoundingClientRect();
        if (rect.width > 0) {
          this.split = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
          this.requestRedraw();
        }
      };
      this.canvas.addEventListener('pointermove', follow);
      this.canvas.addEventListener('pointerdown', (event) => {
        if (event.pointerType !== 'mouse') this.canvas.setPointerCapture(event.pointerId);
        follow(event);
      });
    }

    setSource(url) {
      this.split = 0.5;
      if (this.frameRequest !== null) {
        this.video.cancelVideoFrameCallback(this.frameRequest);
        this.frameRequest = null;
      }
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      this.loading.hidden = false;
      const poster = url.replace(/\.mp4$/, '.jpg');
      this.video.poster = poster;
      const image = new Image();
      image.onload = () => {
        if (this.video.src.endsWith(url) && this.video.videoWidth === 0) this.setAspect(image.naturalWidth, image.naturalHeight);
      };
      image.src = poster;
      this.video.src = url;
      this.watchFrames();
    }

    setAspect(width, height) {
      const frameWidth = this.single ? width : width / 2;
      this.stage.style.aspectRatio = frameWidth + ' / ' + height;
    }

    resize() {
      const video = this.video;
      if (video.videoWidth > 0 && video.videoHeight > 0) this.setAspect(video.videoWidth, video.videoHeight);
      const rect = this.stage.getBoundingClientRect();
      this.scale = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.round(rect.width * this.scale));
      const height = Math.max(1, Math.round(rect.height * this.scale));
      if (this.canvas.width !== width || this.canvas.height !== height) {
        this.canvas.width = width;
        this.canvas.height = height;
        this.draw();
      }
    }

    draw() {
      const video = this.video;
      if (video.readyState < HAVE_CURRENT_DATA || video.videoWidth === 0) return;
      const ctx = this.ctx;
      const width = this.canvas.width;
      const height = this.canvas.height;
      ctx.imageSmoothingQuality = 'high';
      if (this.single) {
        ctx.drawImage(video, 0, 0, width, height);
        if (!this.loading.hidden) this.loading.hidden = true;
        return;
      }
      const half = video.videoWidth / 2;
      const x = Math.round(this.split * width);
      if (x > 0) {
        ctx.drawImage(video, 0, 0, (half * x) / width, video.videoHeight, 0, 0, x, height);
      }
      if (x < width) {
        ctx.drawImage(video, half + (half * x) / width, 0, (half * (width - x)) / width, video.videoHeight,
          x, 0, width - x, height);
      }
      const lineWidth = Math.max(1, Math.round(this.scale));
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
      ctx.shadowBlur = 3 * this.scale;
      ctx.fillStyle = '#fff';
      ctx.fillRect(x - Math.floor(lineWidth / 2), 0, lineWidth, height);
      ctx.restore();
      if (!this.loading.hidden) this.loading.hidden = true;
    }

    requestRedraw() {
      if (this.redrawRequest !== null) return;
      this.redrawRequest = requestAnimationFrame(() => {
        this.redrawRequest = null;
        this.draw();
      });
    }

    watchFrames() {
      if (!HAS_FRAME_CALLBACK || this.frameRequest !== null) return;
      this.frameRequest = this.video.requestVideoFrameCallback(() => {
        this.frameRequest = null;
        this.drawFrame();
        this.watchFrames();
      });
    }

    startLoop() {
      if (this.loopRequest !== null) return;
      const tick = () => {
        if (this.video.paused) {
          this.loopRequest = null;
          return;
        }
        this.drawFrame();
        this.loopRequest = requestAnimationFrame(tick);
      };
      this.loopRequest = requestAnimationFrame(tick);
    }

    drawFrame() {
      this.draw();
      if (this.onVideoFrame) this.onVideoFrame();
    }
  }

  class FlythroughGroup {
    constructor(container, config) {
      this.config = config;
      this.scene = null;
      this.visible = false;
      this.resyncing = false; // True while a resync waits for the seeks of its videos.
      this.resyncCount = 0; // Number of resyncs. A newer resync cancels an older resync that still waits.
      this.userPaused = false; // True after a click on Pause. The videos stay paused until a click on Play.

      const bar = element('div', 'scene-bar');
      const tabs = element('div', 'scene-tabs');
      tabs.setAttribute('role', 'group');
      tabs.setAttribute('aria-label', 'Scenes');
      this.pauseButton = element('button', 'resync-button pause-button', 'Pause');
      this.pauseButton.type = 'button';
      this.pauseButton.setAttribute('aria-pressed', 'false');
      this.pauseButton.addEventListener('click', () => this.setPaused(!this.userPaused));
      const resync = element('button', 'resync-button', 'Resync');
      resync.type = 'button';
      resync.addEventListener('click', () => this.resync());
      bar.append(tabs, this.pauseButton, resync);
      const layout = ['player-single', 'player-pair', 'player-triple'][config.players.length - 1];
      const players = element('div', layout);
      container.append(bar, players);

      this.players = config.players.map((player) => new ComparePlayer(players, player.title, player.single));
      this.buttons = config.scenes.map((scene) => {
        const button = element('button', 'scene-tab', scene.label);
        button.type = 'button';
        if (scene.tooltip) button.title = scene.tooltip;
        button.addEventListener('click', () => this.select(scene));
        tabs.appendChild(button);
        return button;
      });

      if (this.players.length > 1) this.players[0].onVideoFrame = () => this.syncFollowers();

      this.players.forEach((player) => {
        player.playButton.addEventListener('click', () => {
          this.resyncing = false;
          this.visible = true;
          this.setPaused(false);
        });
      });

      const onScreen = new Set();
      const observer = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) onScreen.add(entry.target);
          else onScreen.delete(entry.target);
        });
        this.setVisible(onScreen.size > 0);
      });
      this.players.forEach((player) => observer.observe(player.stage));

      this.select(config.scenes[0]);
    }

    select(scene) {
      if (scene === this.scene) return;
      this.scene = scene;
      this.config.scenes.forEach((item, i) => {
        this.buttons[i].setAttribute('aria-pressed', item === scene ? 'true' : 'false');
      });
      this.players.forEach((player, i) => {
        player.setSource(VIDEO_ROOT + '/' + this.config.players[i].dataset + '/' + scene.id + '.mp4');
      });
      this.resync();
    }

    setVisible(visible) {
      if (visible === this.visible) return;
      this.visible = visible;
      if (this.resyncing) return;
      if (visible) this.playAll();
      else this.players.forEach((player) => player.video.pause());
    }

    playAll() {
      if (this.userPaused) return;
      this.players.forEach((player) => playQuietly(player.video, () => this.showPlayButtons(true)));
    }

    setPaused(paused) {
      this.userPaused = paused;
      this.pauseButton.textContent = paused ? 'Play' : 'Pause';
      this.pauseButton.setAttribute('aria-pressed', paused ? 'true' : 'false');
      if (paused) {
        this.players.forEach((player) => player.video.pause());
      } else {
        this.showPlayButtons(false);
        this.playAll();
      }
    }

    showPlayButtons(show) {
      this.players.forEach((player) => {
        player.playButton.hidden = !show;
      });
    }

    resync() {
      const count = ++this.resyncCount;
      this.resyncing = true;
      const videos = this.players.map((player) => player.video);
      videos.forEach((video) => video.pause());
      Promise.all(videos.map(seekToStart)).then(() => {
        if (count !== this.resyncCount) return;
        this.resyncing = false;
        if (this.visible) this.playAll();
      });
    }

    syncFollowers() {
      if (this.resyncing) return;
      const leader = this.players[0].video;
      if (leader.seeking) return;
      const duration = leader.duration;
      for (let i = 1; i < this.players.length; i++) {
        const follower = this.players[i].video;
        if (follower.seeking || follower.readyState < HAVE_CURRENT_DATA) continue;
        let drift = follower.currentTime - leader.currentTime;
        if (duration > 0 && Number.isFinite(duration)) drift -= duration * Math.round(drift / duration);
        if (Math.abs(drift) > MAX_DRIFT) follower.currentTime = leader.currentTime;
      }
    }
  }

  document.querySelectorAll('[data-flythrough]').forEach((container) => {
    const config = FLYTHROUGHS[container.dataset.flythrough];
    if (config) new FlythroughGroup(container, config);
    else console.warn('compare.js: no scene table entry for', container.dataset.flythrough);
  });
})();
