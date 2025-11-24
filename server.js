require('dotenv').config();
const express = require('express');
const cheerio = require('cheerio');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware to parse raw HTML body and increase body size limit for HTML content
app.use(express.text({ type: 'text/html', limit: '10mb' }));
app.use(express.json({ limit: '10mb' }));

/**
 * Extracts main article content from HTML
 * Removes scripts, styles, navigation, headers, footers, ads, and other non-content elements
 * @param {string} html - Raw HTML content
 * @returns {object} - Extracted content with title, text, and metadata
 */
function extractArticleContent(html) {
  const $ = cheerio.load(html);
  
  // Remove unwanted elements that are not part of article content
  $('script, style, noscript, iframe, nav, header, footer, aside, .advertisement, .ad, .sidebar, .menu, .navigation, .comments, .social-share, .related-posts, .newsletter, .popup, .modal').remove();
  
  // Try to find the article title
  let title = '';
  const titleSelectors = [
    'title',
    'h1.entry-title',
    'h1.post-title',
    'h1.article-title',
    'article h1',
    '.header h1',
    '.post-header h1',
    '.article-header h1',
    'h1[itemprop="headline"]',
    'h1.title',
    'h1'
  ];
  
  for (const selector of titleSelectors) {
    const element = $(selector).first();
    if (element.length && element.text().trim()) {
      title = element.text().trim();
      break;
    }
  }
  
  // If no title found in h1, try meta tags
  if (!title) {
    title = $('meta[property="og:title"]').attr('content') || 
            $('meta[name="twitter:title"]').attr('content') || 
            $('title').text().trim() || '';
  }
  
  // Try to find the main article content - UPDATED SELECTORS
  let articleContent = '';
  const contentSelectors = [
    // Dropbox-specific selectors
    '.dr-article-content__content',
    'article.post',
    'article.entry',
    'article[role="article"]',
    '.post-content',
    '.entry-content',
    '.article-content',
    '.content',
    'main article',
    'article',
    'main',
    '.post-body',
    '[itemprop="articleBody"]'
  ];
  
  let $content = null;
  for (const selector of contentSelectors) {
    const element = $(selector).first();
    if (element.length) {
      $content = element;
      break;
    }
  }
  
  // If no article container found, try to get body content
  if (!$content || !$content.length) {
    $content = $('body');
  }
  
  // Extract text content from paragraphs, headings, lists, etc.
  const textElements = [];
  
  $content.find('h1, h2, h3, h4, h5, h6, p, li, blockquote, pre, code').each((i, elem) => {
    const $elem = $(elem);
    const text = $elem.text().trim();
    
    // Skip elements that are likely navigation or side content
    const parentClasses = $elem.parent().attr('class') || '';
    const grandparentClasses = $elem.parent().parent().attr('class') || '';
    
    // Skip navigation/sidebar content
    if (parentClasses.includes('side-nav') || 
        grandparentClasses.includes('side-nav') ||
        parentClasses.includes('dr-article-content__side-nav') ||
        grandparentClasses.includes('dr-article-content__side-nav')) {
      return;
    }
    
    // Skip CTA/promotional sections
    if ($elem.closest('#cta').length || 
        $elem.closest('.experiencefragment').length ||
        $elem.closest('[class*="cta"]').length) {
      return;
    }
    
    if (text && text.length > 20) { // Filter out very short text snippets
      textElements.push(text);
    }
  });
  
  articleContent = textElements.join('\n\n');
  
  // If content is still too short, get all text from the content container but filter out navigation
  if (articleContent.length < 200 && $content) {
    // Clone to avoid modifying original
    const $cleanContent = $content.clone();
    
    // Remove navigation and side content
    $cleanContent.find('.dr-article-content__side-nav, .side-nav, nav, #cta, .experiencefragment, [class*="cta"]').remove();
    
    articleContent = $cleanContent.text()
      .replace(/\s+/g, ' ') // Replace multiple whitespaces with single space
      .trim();
  }
  
  // Clean up the content - remove excessive whitespace and normalize
  articleContent = articleContent
    .replace(/\n\s*\n\s*\n/g, '\n\n') // Replace multiple blank lines with double newlines
    .replace(/^\s+|\s+$/g, '') // Trim start/end
    .replace(/(\S)\n(\S)/g, '$1 $2'); // Fix single newlines in middle of text
  
  // Extract metadata
  const author = $('meta[name="author"]').attr('content') || 
                 $('meta[property="article:author"]').attr('content') || 
                 $('.author-name').text().trim() || 
                 '';

  const publishDate = $('meta[property="article:published_time"]').attr('content') || 
                      $('meta[name="publish-date"]').attr('content') || 
                      $('time[datetime]').attr('datetime') || 
                      '';
  
  return {
    title,
    content: articleContent,
    metadata: {
      author,
      publishDate,
      contentLength: articleContent.length,
      wordCount: articleContent.split(/\s+/).length
    }
  };
}

/**
 * POST /extract
 * Endpoint to extract article content from HTML
 * Body: Raw HTML content (Content-Type: text/html)
 */
app.post('/extract', (req, res) => {
  try {
    const html = req.body;
    
    if (!html) {
      return res.status(400).json({
        error: 'Missing HTML content',
        message: 'Please provide HTML content in the request body with Content-Type: text/html'
      });
    }
    
    if (typeof html !== 'string') {
      return res.status(400).json({
        error: 'Invalid data type',
        message: 'HTML content must be a string'
      });
    }
    
    const extracted = extractArticleContent(html);
    
    // Check if extraction was successful
    if (!extracted.content || extracted.content.length < 50) {
      return res.status(422).json({
        error: 'Extraction failed',
        message: 'Could not extract meaningful content from the provided HTML',
        extracted
      });
    }
    
    res.json({
      success: true,
      data: extracted
    });
    
  } catch (error) {
    console.error('Error extracting content:', error);
    res.status(500).json({
      error: 'Internal server error',
      message: error.message
    });
  }
});

/**
 * GET /health
 * Health check endpoint
 */
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

/**
 * GET /
 * Root endpoint with API documentation
 */
app.get('/', (req, res) => {
  res.json({
    name: 'HTML Article Extractor API',
    version: '1.0.0',
    endpoints: {
      'POST /extract': {
        description: 'Extract article content from HTML',
        contentType: 'text/html',
        body: 'Raw HTML content (send as text/html)',
        response: {
          success: 'boolean',
          data: {
            title: 'string - Article title',
            content: 'string - Extracted article content',
            metadata: {
              author: 'string',
              publishDate: 'string',
              contentLength: 'number',
              wordCount: 'number'
            }
          }
        }
      },
      'GET /health': {
        description: 'Health check endpoint'
      }
    }
  });
});

// Start server
app.listen(PORT, () => {
  console.log(`HTML Extractor server running on port ${PORT}`);
  console.log(`Health check: http://localhost:${PORT}/health`);
  console.log(`API docs: http://localhost:${PORT}/`);
});

module.exports = app;
