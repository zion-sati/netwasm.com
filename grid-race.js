// Replays the medians measured with Infinite Table's grid benchmark (1,000,000 rows x 20 columns,
// Chrome 149, Apple M5 Pro): each grid shows a sorted-view update after its measured time, and
// repaints a live feed at its measured frame rate. The grids themselves do not run here.
(() => {
  const GRIDS = {
    netwasm: { name: 'Dnet.NetWasm', tag: 'C# on NetWasm', update: 23.8, fps: 119, netwasm: true },
    infinite: { name: 'Infinite Table', tag: 'JavaScript', update: 232, fps: 8.83 },
    muix: { name: 'MUI X', tag: 'JavaScript', update: 867.4, fps: 1.74 },
    aggrid: { name: 'AG Grid', tag: 'JavaScript', update: 2066.5, fps: 0.48 },
    tanstack: { name: 'TanStack Table', tag: 'JavaScript', update: 2197, fps: 0.46 },
  };
  const CAPTIONS = {
    update: 'Update 1,000 of a million rows while the view is sorted by salary, so rows move. Each grid shows the change after its measured median time.',
    feed: 'A live feed of 50 updates a second into the same sorted view. Each grid repaints at its measured frame rate.',
  };
  const VISIBLE = 6;
  const POOL = 9;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const money = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const random = seed => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const makeRows = rand => Array.from({ length: POOL }, () => ({ id: 1 + Math.floor(rand() * 999999), salary: 131000 + rand() * 3000 }));
  const nudge = (rows, rand, spread) => rows.map(row => ({ id: row.id, salary: row.salary * (1 + (rand() * 2 - 1) * spread) }));
  const top = rows => [...rows].sort((a, b) => b.salary - a.salary).slice(0, VISIBLE);
  const duration = ms => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);

  class Lane {
    constructor(grid, host) {
      this.grid = grid;
      this.el = document.createElement('div');
      this.el.className = grid.netwasm ? 'race-lane race-lane-netwasm' : 'race-lane';
      this.el.innerHTML = '<div class="race-lane-head"><b></b><span></span></div>'
        + '<table class="race-table"><thead><tr><th scope="col">ID</th><th scope="col">Salary ↓</th></tr></thead><tbody></tbody></table>'
        + '<div class="race-bar" aria-hidden="true"><i></i></div>'
        + '<p class="race-status"><strong></strong><span></span></p>';
      this.el.querySelector('b').textContent = grid.name;
      this.el.querySelector('.race-lane-head span').textContent = grid.tag;
      this.body = this.el.querySelector('tbody');
      for (let i = 0; i < VISIBLE; i++) {
        this.body.insertRow().append(document.createElement('td'), document.createElement('td'));
      }
      this.bar = this.el.querySelector('.race-bar i');
      this.value = this.el.querySelector('.race-status strong');
      this.detail = this.el.querySelector('.race-status span');
      this.shown = new Map();
      host.append(this.el);
    }

    paint(rows, flash) {
      const before = this.shown;
      this.shown = new Map();
      rows.forEach((row, i) => {
        const tr = this.body.rows[i];
        const [idCell, salaryCell] = tr.cells;
        const previous = before.get(row.id);
        idCell.textContent = row.id;
        salaryCell.textContent = money.format(row.salary);
        salaryCell.classList.toggle('up', previous !== undefined && row.salary > previous);
        salaryCell.classList.toggle('down', previous !== undefined && row.salary < previous);
        if (flash) {
          tr.classList.remove('flash');
          void tr.offsetWidth;
          tr.classList.add('flash');
        }
        this.shown.set(row.id, row.salary);
      });
    }

    clear() {
      this.shown = new Map();
      for (const tr of this.body.rows) {
        tr.classList.remove('flash');
        for (const td of tr.cells) td.classList.remove('up', 'down');
      }
    }

    status(value, detail, fraction) {
      this.value.textContent = value;
      this.detail.textContent = detail;
      this.bar.style.width = `${Math.max(fraction * 100, 1)}%`;
    }
  }

  class GridRace {
    constructor(root) {
      this.root = root;
      const host = root.querySelector('.race-lanes');
      this.lanes = root.dataset.grids.split(',').map(key => new Lane(GRIDS[key.trim()], host));
      this.tabs = [...root.querySelectorAll('[data-mode]')];
      this.caption = root.querySelector('.race-caption');
      this.button = root.querySelector('.race-replay');
      this.mode = 'update';
      this.visible = false;
      this.raced = false;
      this.feedWanted = !reduceMotion.matches;
      this.raf = 0;
      this.timer = 0;

      this.tabs.forEach(tab => tab.addEventListener('click', () => this.switchTo(tab.dataset.mode)));
      this.button.addEventListener('click', () => {
        if (this.mode === 'update') {
          this.race(true);
        } else {
          this.feedWanted = !this.feedWanted;
          this.label();
          this.refresh();
        }
      });
      new IntersectionObserver(entries => {
        this.visible = entries[0].isIntersecting;
        this.refresh();
      }, { threshold: 0.35 }).observe(root);
      document.addEventListener('visibilitychange', () => this.refresh());
      this.switchTo('update');
    }

    switchTo(mode) {
      this.stop();
      this.mode = mode;
      this.tabs.forEach(tab => tab.setAttribute('aria-selected', String(tab.dataset.mode === mode)));
      this.caption.textContent = CAPTIONS[mode];
      this.raced = false;
      this.lanes.forEach(lane => lane.clear());
      if (mode === 'update') {
        this.prepareRace();
      } else {
        this.prepareFeed();
      }
      this.label();
      this.refresh();
    }

    label() {
      this.button.textContent = this.mode === 'update' ? 'Replay' : this.feedWanted ? 'Pause' : 'Play';
    }

    refresh() {
      const onScreen = this.visible && !document.hidden;
      if (this.mode === 'update') {
        if (onScreen && !this.raced) this.race(false);
      } else if (onScreen && this.feedWanted) {
        this.startFeed();
      } else {
        this.stop();
      }
    }

    stop() {
      cancelAnimationFrame(this.raf);
      clearInterval(this.timer);
      this.raf = 0;
      this.timer = 0;
    }

    prepareRace() {
      const rand = random(7);
      this.before = makeRows(rand);
      this.after = nudge(this.before, rand, 0.01);
      this.lanes.forEach(lane => {
        lane.clear();
        lane.paint(top(this.before), false);
        lane.status('0 ms', 'ready', 0);
        lane.el.classList.remove('race-done');
      });
    }

    race(explicit) {
      this.stop();
      this.raced = true;
      this.prepareRace();
      const longest = Math.max(...this.lanes.map(lane => lane.grid.update));
      const finish = lane => {
        lane.paint(top(this.after), true);
        lane.status(`✓ ${duration(lane.grid.update)}`,
          lane.grid.netwasm ? 'done first' : `${Math.round(lane.grid.update / GRIDS.netwasm.update)}x slower`,
          lane.grid.update / longest);
        lane.el.classList.add('race-done');
      };
      if (reduceMotion.matches && !explicit) {
        this.lanes.forEach(finish);
        return;
      }
      const pending = new Set(this.lanes);
      const start = performance.now();
      const frame = now => {
        const elapsed = now - start;
        for (const lane of pending) {
          if (elapsed >= lane.grid.update) {
            finish(lane);
            pending.delete(lane);
          } else {
            lane.status(duration(elapsed), 'updating…', elapsed / longest);
          }
        }
        this.raf = pending.size ? requestAnimationFrame(frame) : 0;
      };
      this.raf = requestAnimationFrame(frame);
    }

    prepareFeed() {
      const fastest = Math.max(...this.lanes.map(lane => lane.grid.fps));
      this.feedRand = random(11);
      this.feedRows = makeRows(this.feedRand);
      this.lanes.forEach(lane => {
        lane.paint(top(this.feedRows), false);
        lane.el.classList.add('race-done');
        lane.status(`${lane.grid.fps} fps`, `a frame every ${duration(1000 / lane.grid.fps)}`, lane.grid.fps / fastest);
      });
    }

    startFeed() {
      if (this.timer) return;
      this.timer = setInterval(() => {
        this.feedRows = nudge(this.feedRows, this.feedRand, 0.0015);
      }, 20);
      const due = new Map(this.lanes.map(lane => [lane, 0]));
      const frame = now => {
        for (const lane of this.lanes) {
          if (now >= due.get(lane)) {
            lane.paint(top(this.feedRows), false);
            due.set(lane, now + 1000 / lane.grid.fps);
          }
        }
        this.raf = requestAnimationFrame(frame);
      };
      this.raf = requestAnimationFrame(frame);
    }
  }

  document.querySelectorAll('.grid-race').forEach(root => new GridRace(root));
})();
