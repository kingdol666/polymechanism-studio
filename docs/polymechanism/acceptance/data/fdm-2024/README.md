# FDM 机理筛选复现数据（Zenodo 14005312）

## 来源

- 数据集：Influence of 3D Printing Conditions on Physical–Mechanical Properties of Polymer Materials
- DOI：https://doi.org/10.5281/zenodo.14005312
- 许可：CC-BY-4.0
- 作者：Lubomír Beníček, Martin Vašina, Pavel Hrbáček
- 原始文件（未在此重复分发，请从 Zenodo 下载）：
  `Bending properties.xlsx`、`Light transmission.xlsx`、
  `Displacement transmissibility.xlsx`、`Sound absorption.xlsx`、`ReadMe.txt`

## 文件

| 文件 | 内容 |
|---|---|
| `tidy_fdm.csv` | 12 行条件级表：材料、D、h、T、E、Rm、应变、雾度、透光、T_peak、f_peak、NRC 等 |
| `tidy_fdm_norm.csv` | 按材料 c1 基线归一化后的筛选输入，含 `iface_density` 等派生列 |
| `mechanism_request.json` | 6 个候选机理 + 12 行数据 + 判据（可直接喂 science CLI） |
| `mechanism_result.json` | 筛选输出：排名、逐响应 R²/adjR²/LOO/AICc、淘汰原因、gaps |

## 折算规则

- 弯曲：读取每个材料工作表右侧的汇总块（条件、均值、样本 SD），
  映射到 c1–c4；PLA 4–5 个样件，PMMA/PETG 3 个。
- 透光：`Measurement ID` 形如 `PLA_0.8/0.4/215`，直接取 Haze（%）与 Transmission（0–1）。
- 振动：0–1600 Hz 扫频，取 20–1600 Hz 内最大传递率为 `T_peak`，对应频率为 `f_peak`。
- 吸声：0–6400 Hz 扫频，`NRC` = 250/500/1000/2000 Hz 四点 α 的算术平均。
  原始 α 存在负值，NRC 仅作辅助参考。
- 归一化：每个材料以 c1 为基线；E/Rm/T/f_peak/T_peak 取比值，雾度/NRC 取差值。

## 复现

```bash
cd science
PYTHONPATH="$PWD/pylibs" python src/pm_science/cli.py \
  < ../docs/polymechanism/acceptance/data/fdm-2024/mechanism_request.json
```

判据：`requiredResponses=[E_rel,haze_delta,trans_rel]`，minR²=0.8，minAdjR²=0.6。

## 数据质量旗标（不要静默使用）

1. 吸声 α 有负值（最低 −1.0），物理上不成立；
2. PMMA c2 断裂应变 9.23%（其余 5.1–5.3%），疑为未断/延性伪影；
3. 振动样品几何/质量/夹持未给出，f_peak 变化幅度远超 E 能解释的范围；
4. 雾度/透光只有仪器 SD，没有样品级重复。

详见 `../../2026-11-28-fdm-mechanism-screening.md`。
