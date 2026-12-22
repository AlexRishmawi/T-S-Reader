document.addEventListener('DOMContentLoaded', () => {
    const stateIdle = document.getElementById('state-idle');
    const stateLoading = document.getElementById('state-loading');
    const stateError = document.getElementById('state-error');
    const stateSuccess = document.getElementById('state-success');

    const summarizeBtn = document.getElementById('summarize-btn');
    const retryBtn = document.getElementById('retry-btn');

    const summaryContent = document.getElementById('summary-content');
    const siteName = document.getElementById('site-name');

    const errorTitle = document.getElementById('error-title');
    const errorMessage = document.getElementById('error-message');

    function setState(state) {
        stateIdle?.classList.remove('active');
        stateLoading?.classList.remove('active');
        stateError?.classList.remove('active');
        stateSuccess?.classList.remove('active');

        switch (state) {
            case 'idle':
                stateIdle.classList.add('active');
                break;
            case 'loading':
                stateLoading.classList.add('active');
                break;
            case 'error':
                stateError.classList.add('active');
                break;
            case 'success':
                stateSuccess.classList.add('active');
                break;
        }
    }

    function appendFormattedInline(parent, text) {
        const parts = text.split(/\*\*(.*?)\*\*/g);
        parts.forEach((part, index) => {
            if (!part) return;
            if (index % 2 === 1) {
                const strong = document.createElement('strong');
                strong.textContent = part;
                parent.appendChild(strong);
            } else {
                parent.appendChild(document.createTextNode(part));
            }
        });
    }

    function getSectionClass(headingText) {
        const lower = headingText.toLowerCase();
        return lower.includes('red flag') || lower.includes('gotcha') ? 'section-warning' : 'section-default';
    }

    function parseSummary(text) {
        const sections = [];

        const currentSection = () => {
            if (!sections.length) sections.push({ heading: '', blocks: [] });
            return sections[sections.length - 1];
        };

        text.split('\n').forEach(line => {
            const trimmed = line.trim();
            // A lone marker is a bullet whose text has not streamed in yet
            if (!trimmed || trimmed === '-' || trimmed === '*') return;

            if (trimmed.startsWith('#')) {
                const heading = trimmed.replace(/^#+\s*/, '').replace(/\*\*/g, '').trim();
                if (heading) sections.push({ heading, blocks: [] });
            } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
                currentSection().blocks.push({ type: 'point', text: trimmed.substring(2).trim() });
            } else {
                currentSection().blocks.push({ type: 'paragraph', text: trimmed });
            }
        });

        return sections;
    }

    function createPoint(text) {
        const li = document.createElement('li');
        const labelled = text.match(/^\*\*(.+?)(?::\*\*|\*\*:)\s*(.*)$/);

        if (labelled) {
            const label = document.createElement('strong');
            label.className = 'point-label';
            label.textContent = labelled[1];
            li.appendChild(label);
        }

        const detail = document.createElement('span');
        detail.className = 'point-detail';
        appendFormattedInline(detail, labelled ? labelled[2] : text);
        li.appendChild(detail);
        return li;
    }

    function createSectionBody(blocks) {
        const fragment = document.createDocumentFragment();
        let currentList = null;

        blocks.forEach(({ type, text }) => {
            if (type === 'point') {
                if (!currentList) {
                    currentList = document.createElement('ul');
                    fragment.appendChild(currentList);
                }
                currentList.appendChild(createPoint(text));
            } else {
                currentList = null;
                const p = document.createElement('p');
                appendFormattedInline(p, text);
                fragment.appendChild(p);
            }
        });

        return fragment;
    }

    function setSectionOpen(section, open) {
        section.querySelector('.section-toggle').setAttribute('aria-expanded', String(open));
        section.querySelector('.section-body').hidden = !open;
    }

    function createSection(index) {
        const section = document.createElement('section');

        const title = document.createElement('h2');
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'section-toggle';
        toggle.setAttribute('aria-controls', `section-body-${index}`);

        const name = document.createElement('span');
        name.className = 'section-name';
        const count = document.createElement('span');
        count.className = 'section-count';
        const chevron = document.createElement('span');
        chevron.className = 'section-chevron';
        toggle.append(name, count, chevron);
        title.appendChild(toggle);

        const body = document.createElement('div');
        body.id = `section-body-${index}`;
        body.className = 'section-body';

        toggle.addEventListener('click', () => {
            section.dataset.toggled = 'true';
            setSectionOpen(section, body.hidden);
        });

        section.append(title, body);
        return section;
    }

    // Runs on every streamed chunk, so it updates sections in place to keep
    // the user's open/closed choices, keyboard focus and scroll position.
    function renderSummary(container, text) {
        const sections = parseSummary(text);
        const firstHeading = sections.findIndex(({ heading }) => heading);

        sections.forEach(({ heading, blocks }, index) => {
            let section = container.children[index];
            if (!section) {
                section = createSection(index);
                container.appendChild(section);
            }

            const sectionClass = getSectionClass(heading);
            const points = blocks.filter(({ type }) => type === 'point').length;

            section.className = `summary-section ${sectionClass}`;
            section.querySelector('h2').hidden = !heading;
            section.querySelector('.section-name').textContent = heading;
            section.querySelector('.section-count').textContent = points || '';
            section.querySelector('.section-body').replaceChildren(createSectionBody(blocks));

            if (!section.dataset.toggled) {
                setSectionOpen(section, !heading || index === firstHeading || sectionClass === 'section-warning');
            }
        });
    }

    async function showSiteName() {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab?.url?.startsWith('http')) return;
        const { hostname } = new URL(tab.url);
        siteName.textContent = hostname.replace(/^www\./, '');
        siteName.title = hostname;
    }

    function requestSummary() {
        setState('loading');
        summaryContent.replaceChildren();
        let fullText = '';

        const port = chrome.runtime.connect({ name: "stream-summary" });

        port.postMessage({ action: 'SUMMARIZE' });

        port.onMessage.addListener((msg) => {
            if (msg.error) {
                handleError(msg.error);
                port.disconnect();
            } else if (msg.status === 'chunk') {
                setState('success');
                fullText += msg.text;
                renderSummary(summaryContent, fullText);
            } else if (msg.status === 'done') {
                port.disconnect();
            }
        });
    }

    function handleError(error) {
        const errorMsg = String(error || '').toLowerCase();
        let title = 'Unable to Summarize';
        let message = "We couldn't finish summarizing this page right now. Please try again in a moment.";

        if (errorMsg.includes('503') || errorMsg.includes('overloaded') || errorMsg.includes('high demand')) {
            title = 'High Demand Right Now';
            message = 'The summarization service is experiencing temporary high traffic. Please wait a few seconds and try again.';
        } else if (errorMsg.includes('rate limit') || errorMsg.includes('429')) {
            title = 'Too Many Requests';
            message = "You've reached the temporary request limit. Please wait a little while before summarizing another page.";
        } else if (errorMsg.includes('internal browser page')) {
            title = 'Unsupported Page';
            message = "Browser settings and internal pages can't be summarized. Open a website's Terms or Privacy page instead.";
        } else if (errorMsg.includes('extract readable text') || errorMsg.includes('invalid input') || errorMsg.includes('no active tab')) {
            title = 'No Readable Terms Found';
            message = "We couldn't find enough readable text on this page. Try opening the full Terms of Service or Privacy Policy.";
        } else if (errorMsg.includes('failed to fetch')) {
            title = 'Unable to Connect';
            message = 'Could not reach the summarization server. Check your internet connection or try again shortly.';
        } else if (errorMsg.includes('internal server error') || errorMsg.includes('500')) {
            title = 'Temporary Server Issue';
            message = 'Something went wrong on our end while analyzing this page. Please try again shortly.';
        }

        if (errorTitle) errorTitle.textContent = title;
        if (errorMessage) errorMessage.textContent = message;
        setState('error');
    }

    if (summarizeBtn) summarizeBtn.addEventListener('click', requestSummary);
    if (retryBtn) retryBtn.addEventListener('click', () => setState('idle'));
    showSiteName().catch(() => {});

});