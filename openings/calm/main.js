// Paste all JavaScript from the <script> tag here
// Logo Interaction
const letters = document.querySelectorAll('.letter');
const animationBtn = document.getElementById('animationBtn');
let hasAnimated = false;

// Individual letter click functionality
letters.forEach(letter => {
    letter.addEventListener('click', () => {
        letter.classList.toggle('active');
    });

    letter.addEventListener('mouseenter', () => {
        if (!letter.classList.contains('active')) {
            letter.style.fill = 'rgba(255, 255, 255, 0.2)';
            letter.style.stroke = 'var(--highlight-color)';
        }
    });

    letter.addEventListener('mouseleave', () => {
        if (!letter.classList.contains('active')) {
            letter.style.fill = 'transparent';
            letter.style.stroke = 'var(--stroke-color)';
        }
    });
});

// Animation sequence
function runAnimation() {
    // Clear all first
    letters.forEach(letter => {
        letter.classList.remove('active', 'visible');
    });
    
    // Animate letters one by one from left to right
    const letterOrder = ['A', 'M', 'E', 'N', 'L', 'E1', 'M1', 'I', 'E2', 'S', 'A1'];
    
    letterOrder.forEach((letterId, index) => {
        setTimeout(() => {
            const letter = document.getElementById(letterId);
            if (letter) {
                letter.classList.add('visible', 'active');
            }
        }, index * 200);
    });
    
    // Show animation button after first run
    if (!hasAnimated) {
        setTimeout(() => {
            animationBtn.classList.add('show');
            hasAnimated = true;
        }, letterOrder.length * 200 + 1000);
    }
}

// 3D hero: fall back to the SVG logo if the 3D scene can't run
const hero = document.getElementById('hero');
const hero3dEl = document.getElementById('hero3d');
if (hero3dEl) {
    // The opening plays on arrival at the top of the page. A link to a section, a reload further down
    // or reduced motion goes straight to the logo. The buttons wait until the opening lands.
    const plays = !matchMedia('(prefers-reduced-motion: reduce)').matches && (location.hash.length < 2 || location.hash === '#hero') && window.scrollY < 40;
    const showButtons = () => { hero.classList.remove('is-opening'); hero3dEl.dataset.opening = 'false'; };
    if (plays && hero3dEl.dataset.opening === 'true') hero.classList.add('has-opening', 'is-opening');
    else hero3dEl.dataset.opening = 'false';
    hero3dEl.addEventListener('hero3d:settling', () => { animationBtn.classList.add('show'); showButtons(); });
    hero3dEl.addEventListener('hero3d:fallback', showButtons);
    hero3dEl.addEventListener('hero3d:fallback', () => hero.classList.remove('has-3d'));
    hero3dEl.addEventListener('hero3d:ready', () => hero.classList.add('has-3d'));
    // if the 3D files never load (offline, blocked CDN), show the SVG logo after eight seconds.
    // Only seconds in view count: a background tab does not start the 3D scene.
    let waited = 0;
    const giveUp = setInterval(() => {
        if (hero3dEl.classList.contains('h3d-live')) { clearInterval(giveUp); return; }
        if (document.hidden || hero3dEl.getBoundingClientRect().bottom < -200 || ++waited < 8) return;
        clearInterval(giveUp);
        hero.classList.remove('has-3d');
        showButtons();
    }, 1000);
}

// Animation button click handler
animationBtn.addEventListener('click', () => {
    runAnimation();
    if (window.hero3d) window.hero3d.replay();
    
    // Temporarily disable button during animation
    animationBtn.style.opacity = '0.5';
    animationBtn.disabled = true;
    
    setTimeout(() => {
        animationBtn.style.opacity = '1';
        animationBtn.disabled = false;
    }, 11 * 200 + 500);
});

// Typing Effect Function
function typeWriter(elementId, text, speed = 50) {
    return new Promise((resolve) => {
        const element = document.getElementById(elementId);
        element.dataset.typing = '1';
        let i = 0;
        
        function type() {
            if (i < text.length) {
                element.innerHTML += text.charAt(i);
                i++;
                setTimeout(type, speed);
            } else {
                element.classList.add('typing-done');
                element.style.minHeight = '';
                resolve();
            }
        }
        type();
    });
}

// About Section Typing Animation
let aboutAnimationTriggered = false;

const TYPED_LINES = {
    'typewriter-1': 'Hello, I\'m',
    'typewriter-2': 'Amen Lemiesa',
    'typewriter-3': 'Computer Science Student at the University of <span class="maize-glow">Michigan</span>'
};

// Hold the room each typed line will need, so the page does not move while the text types in.
function reserveTypedSpace() {
    Object.entries(TYPED_LINES).forEach(([id, html]) => {
        const element = document.getElementById(id);
        if (!element || element.dataset.typing) return;
        element.style.minHeight = '';
        element.innerHTML = html;
        element.style.minHeight = element.offsetHeight + 'px';
        element.innerHTML = '';
    });
}
reserveTypedSpace();
if (document.fonts && document.fonts.ready) document.fonts.ready.then(reserveTypedSpace);
let reserveFrame = 0;
window.addEventListener('resize', () => {
    cancelAnimationFrame(reserveFrame);
    reserveFrame = requestAnimationFrame(reserveTypedSpace);
});

async function triggerAboutAnimation() {
    if (aboutAnimationTriggered) return;
    aboutAnimationTriggered = true;
    
    const lines = [
        { id: 'typing-line-1', typewriterId: 'typewriter-1', text: TYPED_LINES['typewriter-1'] },
        { id: 'typing-line-2', typewriterId: 'typewriter-2', text: TYPED_LINES['typewriter-2'] },
        { id: 'typing-line-3', typewriterId: 'typewriter-3', text: TYPED_LINES['typewriter-3'] },
        { id: 'typing-line-5' },
        { id: 'typing-line-7' }
    ];
    
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const container = document.getElementById(line.id);
        container.classList.add('show');
        
        if (line.text) {
            if (line.id === 'typing-line-3') {
                // Custom typewriter for glowing maize Michigan
                await typeWriterHTML(line.typewriterId, line.text, 30);
            } else {
                await typeWriter(line.typewriterId, line.text, line.id === 'typing-line-4' ? 15 : 30);
            }
        }
        
        await new Promise(resolve => setTimeout(resolve, 300));
    }
}

// Custom typewriter for HTML (for glowing Michigan)
function typeWriterHTML(elementId, html, speed = 50) {
    return new Promise((resolve) => {
        const element = document.getElementById(elementId);
        element.dataset.typing = '1';
        let i = 0;
        let tag = false;
        let temp = '';
        function type() {
            if (i < html.length) {
                let char = html.charAt(i);
                temp += char;
                if (char === '<') tag = true;
                if (char === '>') tag = false;
                element.innerHTML = temp;
                i++;
                setTimeout(type, tag ? 0 : speed);
            } else {
                element.classList.add('typing-done');
                element.style.minHeight = '';
                resolve();
            }
        }
        type();
    });
}

// Scroll to section function
function scrollToSection(sectionId) {
    const section = document.getElementById(sectionId);
    if (section) {
        // a section shorter than the screen lands in the middle of it, the rest at the top
        section.scrollIntoView({ behavior: 'smooth', block: section.offsetHeight < window.innerHeight ? 'center' : 'start' });
    }
}

// Intersection Observer for scroll animations
const observerOptions = {
    threshold: 0.3,
    rootMargin: '0px 0px -100px 0px'
};

const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
        if (entry.isIntersecting) {
            const sectionContent = entry.target.querySelector('.section-content');
            sectionContent.classList.add('animate');
            
            // Trigger about section typing animation
            if (entry.target.id === 'about') {
                setTimeout(() => triggerAboutAnimation(), 500);
            }
            
            // Animate project boxes
            if (entry.target.id === 'projects') {
                const projectBoxes = entry.target.querySelectorAll('.project-box');
                projectBoxes.forEach((box, index) => {
                    setTimeout(() => {
                        box.classList.add('animate');
                    }, index * 200);
                });
            }
        }
    });
}, observerOptions);

// Observe all nav sections
document.querySelectorAll('.nav-section').forEach(section => {
    observer.observe(section);
});

// Run initial animation when page loads
window.addEventListener('load', () => {
    setTimeout(() => {
        runAnimation();
    }, 500);
}); 

function expandItem(item, title, description, imageSrc, videoSrc) {
    let expandedItem = document.getElementById('expanded-item');
    let expandedImageContainer = expandedItem.querySelector('.expanded-image');
    let expandedImage = expandedItem.querySelector('.expanded-image img');
    let expandedTitle = expandedItem.querySelector('.expanded-description h3');
    let expandedDescription = expandedItem.querySelector('.expanded-description p');
    let expandedVideoContainer = expandedItem.querySelector('.expanded-video');
    let expandedVideo = expandedItem.querySelector('.expanded-video iframe');

    expandedImage.src = imageSrc;
    expandedImage.alt = title;
    expandedTitle.textContent = title;
    expandedDescription.textContent = description;
    expandedVideo.src = videoSrc;

    if (videoSrc == '') {
        expandedVideoContainer.style.display = 'none';
        expandedVideo.src = '';
    } else {
        expandedVideoContainer.style.display = 'block';
        expandedVideo.src = videoSrc;
    }

    if (imageSrc == '') {
        expandedImageContainer.style.display = 'none';
        expandedImage.src = '';
    } else {
        expandedImageContainer.style.display = 'block';
        expandedImage.src = imageSrc;
    }

    expandedItem.classList.add('active');
}

function collapseItem() {
    let expandedItem = document.getElementById('expanded-item');
    let expandedVideo = expandedItem.querySelector('.expanded-video iframe');

    expandedItem.classList.remove('active');
    expandedVideo.src = '';
}