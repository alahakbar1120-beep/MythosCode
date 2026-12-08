use std::{fs,path::Path};

fn ensure_windows_icon(){
    let path=Path::new("icons/icon.ico");
    if path.exists(){return}
    if let Some(parent)=path.parent(){let _=fs::create_dir_all(parent);}
    let width=32i32;
    let height=32i32;
    let image_bytes=(width*height*4) as u32;
    let mask_bytes=((width+31)/32*4*height) as u32;
    let mut ico=Vec::with_capacity(22+40+image_bytes as usize+mask_bytes as usize);
    ico.extend_from_slice(&[0,0,1,0,1,0]);
    ico.extend_from_slice(&[32,32,0,0,1,0,32,0]);
    ico.extend_from_slice(&(40u32+image_bytes+mask_bytes).to_le_bytes());
    ico.extend_from_slice(&22u32.to_le_bytes());
    ico.extend_from_slice(&40u32.to_le_bytes());
    ico.extend_from_slice(&width.to_le_bytes());
    ico.extend_from_slice(&(height*2).to_le_bytes());
    ico.extend_from_slice(&1u16.to_le_bytes());
    ico.extend_from_slice(&32u16.to_le_bytes());
    ico.extend_from_slice(&0u32.to_le_bytes());
    ico.extend_from_slice(&image_bytes.to_le_bytes());
    ico.extend_from_slice(&0i32.to_le_bytes());
    ico.extend_from_slice(&0i32.to_le_bytes());
    ico.extend_from_slice(&0u32.to_le_bytes());
    ico.extend_from_slice(&0u32.to_le_bytes());
    for y in 0..height{
        for x in 0..width{
            let white=(x==8||x==9||x==22||x==23)&&y>=8&&y<=24
                ||(y>=8&&y<=16&&((x-y+8).abs()<=1||(x+y-24).abs()<=1));
            let (b,g,r)=if white{(245u8,245u8,245u8)}else{(87u8,119u8,217u8)};
            ico.extend_from_slice(&[b,g,r,255]);
        }
    }
    ico.resize(22+40+image_bytes as usize+mask_bytes as usize,0);
    let _=fs::write(path,ico);
}

fn main(){
    ensure_windows_icon();
    println!("cargo:rerun-if-changed=build.rs");
    tauri_build::build()
}
