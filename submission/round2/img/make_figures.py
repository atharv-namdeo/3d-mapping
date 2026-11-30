import json, glob, os, numpy as np
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.colors import ListedColormap, LinearSegmentedColormap
from matplotlib.patches import Rectangle
from PIL import Image
D = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(D, 'img'); os.makedirs(OUT, exist_ok=True)
plt.rcParams.update({'font.family': 'Inter', 'font.size': 9, 'axes.edgecolor': '#c9ced8', 'axes.linewidth': 0.6,
                     'xtick.color': '#7a8394', 'ytick.color': '#7a8394', 'xtick.labelsize': 7, 'ytick.labelsize': 7})
INK, BLUE, CORAL, MUTED = '#1b2230', '#2f6fe0', '#e5484d', '#8a93a3'
data = json.load(open(os.path.join(D, 'figdata.json')))

def layers(d):
    W, H = d['size']; res = d['res']; ox, oz = d['origin']
    walk = np.array(d['walkable'], np.uint8).reshape(H, W)
    hgt = np.array(d['height'], np.float32).reshape(H, W)
    ext = [ox, ox + W * res, oz + H * res, oz]
    return walk, hgt, ext

def base(ax, d, unseen='#f1f3f6'):
    walk, hgt, ext = layers(d)
    img = np.zeros(walk.shape + (3,), np.float32)
    img[:] = np.array([241, 243, 246]) / 255                      # never observed
    img[walk == 1] = np.array([214, 238, 222]) / 255              # walkable floor
    obst = (hgt > 0.05)
    shade = np.clip(hgt / 1.8, 0, 1)[..., None]
    img[obst] = ((1 - shade) * np.array([150, 158, 172]) / 255 + shade * np.array([45, 52, 66]) / 255)[obst]
    ax.imshow(img, extent=ext, interpolation='nearest')
    return ext

def path(ax, pts, **kw):
    p = np.array(pts); ax.plot(p[:, 0], p[:, 1], **kw)

# ── Figure: planner on the office (route + zoom) ─────────────────────────────
d = data['office']
fig, axs = plt.subplots(1, 2, figsize=(7.2, 4.6), gridspec_kw={'width_ratios': [1.05, 1]})
for ax in axs:
    ext = base(ax, d)
    path(ax, d['raw'], color='#f59e0b', lw=0.9, ls='-', alpha=0.95, label='A* on the 5 cm grid (417 steps)')
    pts = np.array(d['points'])
    path(ax, d['points'], color=BLUE, lw=2.2, solid_capstyle='round', label='Final route (14 points)')
    s, g = d['start'], d['goal']
    ax.scatter([s[0]], [s[1]], s=36, color=INK, zorder=5); ax.scatter([g[0]], [g[1]], s=46, color=CORAL, zorder=5, edgecolor='white', lw=1)
    ax.set_xticks([]); ax.set_yticks([])
axs[0].annotate('start', s, xytext=(8, -2), textcoords='offset points', fontsize=8, color=INK)
axs[0].annotate(d['poi'], d['goal'], xytext=(4, -14), textcoords='offset points', fontsize=8, color=CORAL, ha='center', weight='bold',
                bbox=dict(boxstyle='round,pad=0.25', fc='white', ec='none', alpha=0.85))
# zoom window around the first doorway turn
pts = np.array(d['points'])
turn = [abs(np.arctan2(*(pts[k + 1] - pts[k])[::-1]) - np.arctan2(*(pts[k] - pts[k - 1])[::-1])) for k in range(1, len(pts) - 1)]
turn = [min(t, 2 * np.pi - t) for t in turn]
cx, cz = pts[1 + int(np.argmax(turn))]
zx0, zx1, zz0, zz1 = cx - 2.2, cx + 2.6, cz - 1.6, cz + 4.4
axs[1].set_xlim(zx0, zx1); axs[1].set_ylim(zz1, zz0)
axs[0].add_patch(Rectangle((zx0, zz0), zx1 - zx0, zz1 - zz0, fill=False, ec=INK, lw=0.8, ls='--'))
# body-width corridor in the zoom: the walker's 0.22 m radius drawn to scale
from matplotlib.collections import LineCollection
axs[1].plot(pts[:, 0], pts[:, 1], color=BLUE, alpha=0.16, lw=1, zorder=1)
for k in range(len(pts) - 1):
    a, b = pts[k], pts[k + 1]; n = max(2, int(np.hypot(*(b - a)) / 0.05))
    for t in np.linspace(0, 1, n):
        axs[1].add_patch(plt.Circle(a + (b - a) * t, 0.22, color=BLUE, alpha=0.035, lw=0))
axs[0].set_title('a   Office, 20.7 m route through two doorways', loc='left', fontsize=9, color=INK, weight='semibold')
axs[1].set_title('b   The turn, zoomed. Blue band = body width', loc='left', fontsize=9, color=INK, weight='semibold')
leg = axs[1].legend(loc='lower right', fontsize=7.5, frameon=True, framealpha=0.95, edgecolor='#d5dae2')
for ax in axs:
    for sp in ax.spines.values(): sp.set_color('#d5dae2')
fig.tight_layout(w_pad=1.2)
fig.savefig(os.path.join(OUT, 'fig_planner.png'), dpi=220); plt.close(fig)

# ── Figure: hostel walkable map with the walk and a route ────────────────────
d = data['hostel']
traj = json.load(open('/home/user/3d-mapping/app/scenes/hostel/trajectory.json'))['points']
nav = json.load(open('/home/user/3d-mapping/app/scenes/hostel/nav.json'))
M = np.array(nav['frame']['sourceToNav'])
tp = np.array(traj); tw = (M @ np.c_[tp[:, 0], np.zeros(len(tp)), tp[:, 1], np.ones(len(tp))].T).T[:, [0, 2]]
fig, ax = plt.subplots(figsize=(3.2, 5.0))
ext = base(ax, d)
ax.plot(tw[:, 0], tw[:, 1], color=MUTED, lw=0.7, alpha=0.9, label='Phone walk (174 m)')
path(ax, d['points'], color=BLUE, lw=1.8, label=f"Route to the Staircase ({d['length']:.0f} m)")
ax.scatter([d['start'][0]], [d['start'][1]], s=22, color=INK, zorder=5); ax.scatter([d['goal'][0]], [d['goal'][1]], s=30, color=CORAL, zorder=5, edgecolor='white', lw=0.8)
ax.annotate('Lobby', d['start'], xytext=(-8, 0), textcoords='offset points', ha='right', va='center', fontsize=7.5, color=INK, weight='semibold')
ax.annotate('Staircase', d['goal'], xytext=(0, -10), textcoords='offset points', ha='center', fontsize=7.5, color=CORAL, weight='semibold')
walk, hgt, ext = layers(d)
ys, xs = np.nonzero(walk); res = d['res']; ox, oz = d['origin']
ax.set_xlim(ox + xs.min() * res - 1.5, ox + xs.max() * res + 1.5); ax.set_ylim(oz + ys.max() * res + 1.5, oz + ys.min() * res - 1.5)
ax.set_xticks([]); ax.set_yticks([])
for sp in ax.spines.values(): sp.set_color('#d5dae2')
# 5 m scale bar
x0, y0 = ax.get_xlim()[0] + 1.5, ax.get_ylim()[0] - 1.5
ax.plot([x0, x0 + 5], [y0, y0], color=INK, lw=2); ax.text(x0 + 2.5, y0 - 0.8, '5 m', ha='center', fontsize=7, color=INK)
ax.legend(loc='center', fontsize=7, frameon=True, framealpha=0.95, edgecolor='#d5dae2', bbox_to_anchor=(0.55, 0.5))
fig.tight_layout(); fig.savefig(os.path.join(OUT, 'fig_hostel_map.png'), dpi=240); plt.close(fig)
fig, ax = plt.subplots(figsize=(2.2, 3.6))
base(ax, d)
ax.plot(tw[:, 0], tw[:, 1], color=MUTED, lw=0.9)
path(ax, d['points'], color=BLUE, lw=2.0)
ax.scatter([d['start'][0]], [d['start'][1]], s=18, color=INK, zorder=5); ax.scatter([d['goal'][0]], [d['goal'][1]], s=26, color=CORAL, zorder=5, edgecolor='white', lw=0.8)
ax.set_xlim(ox + xs.min() * res - 0.8, ox + xs.max() * res + 0.8); ax.set_ylim(oz + ys.max() * res + 0.8, oz + ys.min() * res - 0.8)
ax.set_xticks([]); ax.set_yticks([]); [sp.set_visible(False) for sp in ax.spines.values()]
fig.subplots_adjust(0, 0, 1, 1); fig.savefig(os.path.join(OUT, 'tile_walkable.png'), dpi=300); plt.close(fig)

# ── Photo + depth of one PoseCam frame ───────────────────────────────────────
S = os.path.dirname(D)
f = sorted(glob.glob(S + '/hostel_dl/frames/000488_*.jpg'))[0]
photo = Image.open(f).convert('RGB').transpose(Image.Transpose.ROTATE_270)
photo.save(os.path.join(OUT, 'step_photo.jpg'), quality=90)
dep = np.load(S + '/hostel_depth/000488.npy').astype(np.float32) * 0.5693
dep = np.rot90(dep, k=-1)
fig = plt.figure(figsize=(photo.width / 100, photo.height / 100), dpi=100)
ax = fig.add_axes([0, 0, 1, 1]); ax.axis('off')
ax.imshow(dep, cmap='magma_r', vmin=1.4, vmax=4.6)
fig.savefig(os.path.join(OUT, 'step_depth.png'), dpi=100); plt.close(fig)
print('depth range m', round(float(dep.min()), 2), round(float(np.percentile(dep, 95)), 2))
print('ok')
