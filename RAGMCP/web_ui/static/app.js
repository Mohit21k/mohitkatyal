// Frontend Application Logic for Developer RAG & MCP Hub

document.addEventListener('DOMContentLoaded', () => {
    initNavigation();
    loadStats();
    loadDocuments();
    loadMCPMetadata();
    setupEventListeners();
});

// Navigation & Tab Switching
function initNavigation() {
    const navButtons = document.querySelectorAll('.nav-item');
    const tabPages = document.querySelectorAll('.tab-page');
    const pageTitle = document.getElementById('page-title');

    const titles = {
        'overview': 'Overview & System Metrics',
        'ingest': 'Ingestion Pipeline & Vectorization',
        'search': 'Hybrid Search Inspector (Vector + BM25 + RRF)',
        'rag': 'Grounded RAG QA Chat & Citation Inspector',
        'mcp': 'Model Context Protocol (MCP) Server Explorer'
    };

    navButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const targetTab = btn.getAttribute('data-tab');

            navButtons.forEach(b => b.classList.remove('active'));
            tabPages.forEach(p => p.classList.remove('active'));

            btn.classList.add('active');
            document.getElementById(`tab-${targetTab}`).classList.add('active');
            pageTitle.textContent = titles[targetTab] || 'Dashboard';
        });
    });
}

// Global API Helpers
async function fetchAPI(endpoint, options = {}) {
    try {
        const res = await fetch(endpoint, options);
        if (!res.ok) {
            const errData = await res.json().catch(() => ({ detail: 'HTTP Error' }));
            throw new Error(errData.detail || `Server returned ${res.status}`);
        }
        return await res.json();
    } catch (err) {
        console.error(`API Error on ${endpoint}:`, err);
        throw err;
    }
}

// Tab 1: Load Stats & Sources
async function loadStats() {
    try {
        const stats = await fetchAPI('/api/stats');
        document.getElementById('stat-chunks').textContent = stats.total_chunks || 0;
        document.getElementById('stat-docs').textContent = stats.total_documents || 0;
        document.getElementById('stat-model').textContent = stats.embedding_model || 'all-MiniLM-L6-v2';
        document.getElementById('stat-db').textContent = stats.collection_name || 'developer_kb';
    } catch (err) {
        document.getElementById('system-status').textContent = 'API Offline';
    }
}

async function loadDocuments() {
    try {
        const sources = await fetchAPI('/api/documents');
        const tbody = document.getElementById('sources-tbody');
        const badge = document.getElementById('source-count-badge');

        badge.textContent = `${sources.length} sources`;

        if (sources.length === 0) {
            tbody.innerHTML = '<tr><td colspan="4" class="text-muted">No documents indexed yet. Ingest files via Ingestion tab.</td></tr>';
            return;
        }

        tbody.innerHTML = sources.map(src => `
            <tr>
                <td><strong>${src.file_name}</strong></td>
                <td><span class="badge">${src.file_type}</span></td>
                <td>${src.chunk_count} chunks</td>
                <td class="text-muted" style="font-family: var(--font-mono); font-size: 0.75rem;">${src.source_path}</td>
            </tr>
        `).join('');
    } catch (err) {
        console.error('Error loading sources:', err);
    }
}

// Tab 2: Ingestion
function setIngestPath(path) {
    document.getElementById('ingest-path-input').value = path;
}

async function runIngest() {
    const pathInput = document.getElementById('ingest-path-input');
    const resultBox = document.getElementById('ingest-result');
    const path = pathInput.value.trim();

    if (!path) return;

    resultBox.classList.remove('hidden');
    resultBox.innerHTML = '<span class="text-muted">Ingesting and generating vector embeddings...</span>';

    try {
        const res = await fetchAPI('/api/ingest', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: path })
        });

        resultBox.innerHTML = `
            <div style="color: var(--success); font-weight: 600;">✓ Ingestion Complete!</div>
            <div style="font-size: 0.85rem; margin-top: 0.3rem;">
                Path: <code>${res.path}</code><br>
                Chunks Vectorized: <strong>${res.chunks_ingested}</strong>
            </div>
        `;

        loadStats();
        loadDocuments();
    } catch (err) {
        resultBox.innerHTML = `<div style="color: #ef4444;">❌ Ingestion Failed: ${err.message}</div>`;
    }
}

// Tab 3: Search Inspector
async function runSearch() {
    const queryInput = document.getElementById('search-query-input');
    const modeSelect = document.getElementById('search-mode-select');
    const listContainer = document.getElementById('search-results-list');
    const countBadge = document.getElementById('search-results-count');

    const query = queryInput.value.trim();
    const mode = modeSelect.value;

    if (!query) return;

    listContainer.innerHTML = '<div class="text-muted">Searching vector index...</div>';

    try {
        const res = await fetchAPI('/api/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: query, mode: mode, top_k: 5 })
        });

        const results = res.results || [];
        countBadge.textContent = `${results.length} retrieved`;

        if (results.length === 0) {
            listContainer.innerHTML = '<div class="empty-state">No matching chunks found. Try another query or ingest documents.</div>';
            return;
        }

        listContainer.innerHTML = results.map((item, idx) => {
            const meta = item.metadata || {};
            const scoreLabel = mode === 'hybrid'
                ? `RRF Score: ${item.rrf_score}`
                : mode === 'vector'
                ? `Similarity: ${item.similarity_score}`
                : `BM25 Score: ${item.bm25_score}`;

            return `
                <div class="result-card">
                    <div class="result-meta">
                        <div>
                            <strong>#${idx + 1} ${meta.file_name || 'Doc'}</strong>
                            <span class="text-muted">(Lines ${meta.start_line}-${meta.end_line})</span>
                        </div>
                        <span class="score-tag">${scoreLabel}</span>
                    </div>
                    <pre class="result-code">${escapeHTML(item.text)}</pre>
                </div>
            `;
        }).join('');
    } catch (err) {
        listContainer.innerHTML = `<div style="color: #ef4444;">Search Error: ${err.message}</div>`;
    }
}

// Tab 4: Grounded RAG Chat
async function sendChatMessage() {
    const chatInput = document.getElementById('chat-input');
    const messagesContainer = document.getElementById('chat-messages');
    const query = chatInput.value.trim();

    if (!query) return;

    // Add User Message
    appendMessage(query, 'user');
    chatInput.value = '';

    // Add Bot Loading Message
    const loadingId = appendMessage('Retrieving context & synthesizing response...', 'bot', true);

    try {
        const res = await fetchAPI('/api/ask', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: query, top_k: 4 })
        });

        // Replace loading message with answer
        const loadingElem = document.getElementById(loadingId);
        if (loadingElem) {
            const contentDiv = loadingElem.querySelector('.msg-content');
            contentDiv.innerHTML = formatMarkdown(res.answer);
        }
    } catch (err) {
        const loadingElem = document.getElementById(loadingId);
        if (loadingElem) {
            const contentDiv = loadingElem.querySelector('.msg-content');
            contentDiv.innerHTML = `<span style="color: #ef4444;">RAG Query Failed: ${err.message}</span>`;
        }
    }
}

function appendMessage(text, sender, isLoading = false) {
    const messagesContainer = document.getElementById('chat-messages');
    const msgId = 'msg-' + Date.now();

    const msgDiv = document.createElement('div');
    msgDiv.className = `message ${sender === 'user' ? 'user-msg' : 'bot-msg'}`;
    msgDiv.id = msgId;

    msgDiv.innerHTML = `
        <div class="avatar">${sender === 'user' ? '👤' : '⚡'}</div>
        <div class="msg-content">${isLoading ? text : formatMarkdown(text)}</div>
    `;

    messagesContainer.appendChild(msgDiv);
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
    return msgId;
}

// Tab 5: MCP Metadata & Testing
async function loadMCPMetadata() {
    try {
        const tools = await fetchAPI('/api/mcp/tools');
        const resources = await fetchAPI('/api/mcp/resources');
        const prompts = await fetchAPI('/api/mcp/prompts');

        document.getElementById('mcp-tools-list').innerHTML = tools.map(t => `
            <div class="mcp-item-badge">
                <strong>${t.name}</strong>
                <p>${t.description}</p>
            </div>
        `).join('');

        document.getElementById('mcp-resources-list').innerHTML = resources.map(r => `
            <div class="mcp-item-badge">
                <strong>${r.uri}</strong>
                <p>${r.name} - ${r.description}</p>
            </div>
        `).join('');

        document.getElementById('mcp-prompts-list').innerHTML = prompts.map(p => `
            <div class="mcp-item-badge">
                <strong>${p.name}</strong>
                <p>${p.description}</p>
            </div>
        `).join('');
    } catch (err) {
        console.error('Error loading MCP metadata:', err);
    }
}

async function runMCPToolCall() {
    const toolSelect = document.getElementById('mcp-tool-select');
    const argsArea = document.getElementById('mcp-tool-args');
    const responseBox = document.getElementById('mcp-response-box');

    const toolName = toolSelect.value;
    let args = {};

    try {
        args = JSON.parse(argsArea.value.trim() || '{}');
    } catch (e) {
        alert('Invalid JSON in arguments field');
        return;
    }

    responseBox.classList.remove('hidden');
    responseBox.textContent = 'Executing MCP Tool Call via FastMCP Protocol...';

    try {
        const res = await fetchAPI('/api/mcp/invoke-tool', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tool_name: toolName, arguments: args })
        });

        responseBox.textContent = JSON.stringify(res, null, 2);
    } catch (err) {
        responseBox.textContent = `Error executing MCP Tool Call: ${err.message}`;
    }
}

// Utility Functions
function setupEventListeners() {
    document.getElementById('btn-refresh-stats').addEventListener('click', () => {
        loadStats();
        loadDocuments();
    });

    document.getElementById('btn-ingest-path').addEventListener('click', runIngest);
    document.getElementById('btn-run-search').addEventListener('click', runSearch);

    document.getElementById('btn-send-chat').addEventListener('click', sendChatMessage);
    document.getElementById('chat-input').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') sendChatMessage();
    });

    document.getElementById('btn-invoke-mcp').addEventListener('click', runMCPToolCall);
}

function escapeHTML(str) {
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatMarkdown(text) {
    return text
        .replace(/### (.*?)\n/g, '<h3>$1</h3>')
        .replace(/#### (.*?)\n/g, '<h4>$1</h4>')
        .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.*?)\*/g, '<em>$1</em>')
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\n/g, '<br>');
}
