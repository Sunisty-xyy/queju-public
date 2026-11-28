# 右臂右手 GLB 提示词

正向提示词只描述几何、骨骼、材质和空节点，不加入用途或场景描述。

## 正向提示词

```text
Output constraint: exactly one right arm from a capped upper-arm cut through five fingertips, with no neck, shoulder mass, chest, torso, body, head, left arm, second hand, or clothing. Use a straight rest pose along +X with length 0.72 m and a maximum cross-section of 0.15 m by 0.13 m; the complete bounding box must remain elongated by at least 4.5:1. Export smooth vertex normals, non-overlapping TEXCOORD_0 UVs, normalized skin weights, a complete bone hierarchy, and one smooth skin material. Do not generate a thin stick, a body bust, or faceted low-poly surfaces.

Generate one closed, watertight, skinnable right-arm mesh from the top of the upper arm through all five fingertips. The upper-arm cross section is capped. Use a real-world scale, Y-up, +Z-forward coordinate system. The five fingers are complete and separate, the thumb is opposed, the palm normal points toward -Y, and the fingers are naturally slightly apart. The mesh is continuous, manifold, and free of intersections. Target 25000–80000 triangles. Apply rotation and scale, with root transform 1,1,1.

Use one PBR skin material: baseColor #E8C4AE, metallic=0, roughness=0.55. Normalize all skin weights.

Bone hierarchy:
ArmRoot
└─ Shoulder_R
   └─ UpperArm_R
      └─ Forearm_R
         └─ Hand_R
            ├─ Thumb1_R → Thumb2_R → Thumb3_R
            ├─ Index1_R → Index2_R → Index3_R
            ├─ Middle1_R → Middle2_R → Middle3_R
            ├─ Ring1_R → Ring2_R → Ring3_R
            ├─ Pinky1_R → Pinky2_R → Pinky3_R
            └─ TileSocket

TileSocket is an empty child node of Hand_R at the thumb-index pinch point. Its local transform is identity. It contains no geometry.

Export PlayerArm_Right.glb with mesh, skeleton, skinning, and materials. Do not include animation.
```

## 负向提示词

```text
cuboid proportions, neck, shoulder mass, chest, torso, body, head, left arm, second arm, mirrored arm, clothing, thin shell, paper, transparent thickness, glass, hollow, floating, sharp corner, missing corner, broken surface, non-manifold, overlapping UV, non-uniform scale, duplicate mesh, extra hand, extra fingers, fused fingers, missing fingers, disconnected arm, open upper-arm section, prop, base, floor, background, scene, camera, light, text, number, logo, watermark, UI, baked shadow, mirror reflection, low-poly jaggies
```
