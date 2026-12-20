//! Branded PNGs for articles without a cover photo.
use std::{fmt::Write as _, sync::OnceLock};

use resvg::{tiny_skia, usvg};
use sha2::{Digest, Sha256};

pub(crate) const FALLBACK: &str = "/assets/share-card-v1.png";

pub(crate) fn filename(title: &str) -> String {
    let hash = Sha256::digest(title.as_bytes());
    format!("share-v1-{}.png", hex::encode(&hash[..12]))
}

pub(crate) fn render(title: &str) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    static OPTIONS: OnceLock<usvg::Options<'static>> = OnceLock::new();
    let options = OPTIONS.get_or_init(|| {
        let mut options = usvg::Options::default();
        options.fontdb_mut().load_system_fonts();
        options
    });

    let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
    let characters: Vec<_> = title.chars().filter(|c| !c.is_control()).take(61).collect();
    let mut svg = String::from(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
        <rect width="1200" height="630" fill="#102a25"/>
        <path d="M72 75h1056M72 555h1056" stroke="#396054" stroke-width="2"/>
        <rect x="72" y="110" width="64" height="64" rx="14" fill="#1d6b5a"/>
        <path d="M86 124h10v36H86zm13 0h10v36H99z" fill="#f2f5f3"/>
        <path d="M112 124h10v36h-10z" fill="#b1e0af"/>
        <path d="M89 132h4m9 0h4m9 0h4" stroke="#1d6b5a" stroke-width="2"/>
        <g font-family="'Noto Sans CJK SC', 'PingFang SC', sans-serif">
        <text x="156" y="155" fill="#b1e0af" font-size="34">RM 文库</text>
        <text x="72" y="515" fill="#b1e0af" font-size="27">RoboMaster 开发者论坛文章归档</text>"##,
    );
    for (index, row) in characters[..characters.len().min(60)]
        .chunks(20)
        .enumerate()
    {
        let mut line: String = row.iter().collect();
        if index == 2 && characters.len() > 60 {
            line.pop();
            line.push('…');
        }
        let line = line
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        let y = 270 + index * 70;
        write!(
            svg,
            r##"<text x="72" y="{y}" fill="#f2f5f3" font-size="50" font-weight="bold">{line}</text>"##,
        )?;
    }
    svg.push_str("</g></svg>");
    let tree = usvg::Tree::from_str(&svg, options)?;
    let mut image = tiny_skia::Pixmap::new(1200, 630).ok_or("invalid share card size")?;
    resvg::render(&tree, tiny_skia::Transform::identity(), &mut image.as_mut());
    Ok(image.encode_png()?)
}
