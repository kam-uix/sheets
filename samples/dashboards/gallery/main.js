// Source image collection: the pictures in the project's images/ folder (img-1.jpg ... img-8.jpg).
// They are plain URLs, so nothing has to be imported into the workspace first.
const imageUrls = [
  'images/img-1.jpg',
  'images/img-2.jpg',
  'images/img-3.jpg',
  'images/img-4.jpg',
  'images/img-5.jpg',
  'images/img-6.jpg',
  'images/img-7.jpg',
  'images/img-8.jpg'
];

// Keep only the pictures that really load, so a missing file never leaves a broken card in the ring.
const exists = (src) => new Promise((done) => {
    const probe = new Image();
    probe.onload = () => done(true);
    probe.onerror = () => done(false);
    probe.src = src;
});
let items = [];
for (const src of imageUrls)
    if (await exists(src)) items.push(src);

// A page opened straight from disk (file://) is not allowed to read images/ - then use the pictures that are in the
// workspace's Images folder instead (KAM.list / KAM.image give them as data URLs; see "node tools/pack-images.js").
if (!items.length) {
    const inWorkspace = (await KAM.list()).filter((f) => f.type === 'image').sort((a, b) => a.path.localeCompare(b.path, undefined, {
        numeric: true
    }));
    items = await Promise.all(inWorkspace.map((f) => KAM.image(f.path)));
}

const hint = document.getElementById('hint');
if (!items.length) {
    hint.textContent = 'No pictures found - add img-1.jpg ... img-8.jpg to images/ (opened from disk? run node tools/pack-images.js)';
} else {
    // Initialize the KAM 3D Carousel engine with customized configuration options
    const carousel = new KAMCarousel({
        container: '#my-carousel', // Target DOM element selector where the carousel will be injected
        items, // Array of source image URLs to populate the 3D cards
        cardWidth: '18.5em', // Custom width dimension for each individual carousel card
        perspective: '35em', // 3D scene depth perspective for the visual depth effect
        duration: '25s', // Duration of a full automatic rotation cycle (used when scrollRotate is false)
        pauseOnHover: false, // Determines whether the automatic rotation pauses on mouse hover
        scrollRotate: true, // Enables or disables 3D rotation driven by page scroll instead of auto-animation
        scrollContainer: '.scroll-container' // Wrapper element selector defining the height/range for the scroll trigger
    });
    window.addEventListener('scroll', () => hint.classList.add('gone'), {
        once: true
    });
}