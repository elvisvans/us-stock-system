import unittest

from engine.sector_classify import (
    is_placeholder_sector,
    parse_finviz_quote_classification,
)


FINVIZ_HTML = """
<div class="quote-header_categories">
  <a href="/screener/stocks?v=111&f=sec_technology" class="quote-header_category" title="Technology">Technology</a>
  <a href="/screener/stocks?v=111&f=industry_softwareinfrastructure" class="quote-header_category" title="Software - Infrastructure">Software - Infrastructure</a>
  <a href="/screener/stocks?v=111&f=geo_usa" class="quote-header_category" title="USA">USA</a>
</div>
"""


class SectorClassifyTests(unittest.TestCase):
    def test_placeholders_are_not_sectors(self):
        for value in ("MKT", "SPY", "SEC:LOW", "FINVIZ", "CUSTOM", ""):
            self.assertTrue(is_placeholder_sector(value), value)
        self.assertFalse(is_placeholder_sector("CIBR"))
        self.assertFalse(is_placeholder_sector("XLK"))

    def test_parse_finviz_quote_sector_and_industry(self):
        info = parse_finviz_quote_classification(FINVIZ_HTML)
        self.assertIsNotNone(info)
        self.assertEqual(info["sector"], "Technology")
        self.assertEqual(info["industry"], "Software - Infrastructure")
        self.assertEqual(info["source"], "finviz")

    def test_parse_finviz_quote_without_sector_returns_none(self):
        self.assertIsNone(parse_finviz_quote_classification("<html><body>No quote</body></html>"))
